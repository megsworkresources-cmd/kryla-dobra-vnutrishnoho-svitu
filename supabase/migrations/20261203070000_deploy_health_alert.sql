-- A verdict nobody hears about is the same as no check at all.
--
-- `deploy-health-probe` (`20261203042000`) compares production with main every hour and
-- `deploy-health-probe-settle` records the verdict as one `deploy_health_probes` row. The
-- only reader was `deploy-health.yml`, which runs on every push — so a merge is checked
-- within minutes — and on a daily schedule this repository's GitHub scheduler fires 12–20
-- hours late. A deployment that goes stale while nothing is being pushed (a rollback, an
-- expired certificate, a Supabase Site URL change, a Lovable re-sync, the probe job itself
-- stopping) therefore stayed a row in a table until someone happened to open the Actions
-- tab. This closes that gap without a GitHub token.
--
-- The delivery path is a webhook URL in Vault, `deploy_alert_webhook_url`: every five
-- minutes at :03 `deploy-health-alert` reads the last settled probe and POSTs a short
-- message when the verdict is bad. A webhook is not a PAT — it is a URL the owner already
-- controls (Slack, Discord, Google Chat, ntfy, or any endpoint that accepts JSON) — and
-- nothing here publishes to GitHub on its own. `pg_net` needs no other credential: there
-- is no token to create, rotate or leak.
--
-- Without that secret the job records `no_channel` once every six hours, exactly as
-- `report-watch-dispatch` records `no_token`, and `public.deploy_health_probe_health`
-- reports it, so a missing channel is visible instead of silent.
--
-- What alerts, and when:
--   unreachable  production /version.json answered without a commit — immediately;
--   behind       production serves another commit and main's merge is over 45 minutes old
--                (younger merges are still building, and the push run covers that window);
--   unknown      three settled probes in a row could not read main from GitHub's API;
--   stale_probe  no probe for two hours — the dead-man's switch for the probe itself,
--                which is why it is a separate cron entry from it;
--   recovered    the first settled probe back in sync, once, when a delivered message had
--                opened the incident.
-- Each incident alerts once and is re-sent every six hours while it lasts (every thirty
-- minutes while the webhook itself is failing), so a phone is not buzzed by the same
-- outage every five minutes.
--
-- The decision and the message body are two small functions of their own: the alerting
-- statement is then short enough to read at a glance, and each piece can be changed or
-- tested without touching the delivery path.

create table if not exists public.deploy_health_alerts (
  id bigint generated always as identity primary key,
  attempted_at timestamptz not null default now(),
  kind text not null check (
    kind in ('behind', 'unreachable', 'unknown', 'stale_probe', 'recovered')
  ),
  status text not null check (
    status in ('queued', 'sent', 'failed', 'no_channel')
  ),
  detail text,
  request_id bigint,
  http_status integer
);

comment on table public.deploy_health_alerts is
  'One row per alert the hourly production probe tried to send: the verdict, whether the webhook accepted it, and the pg_net request id. No token, no content, no account data.';

-- Closed by default: the cron job writes and reads it as the owner. The aggregate view
-- below is the only surface that leaves the database.
alter table public.deploy_health_alerts enable row level security;

create index if not exists deploy_health_alerts_recent
  on public.deploy_health_alerts (attempted_at desc);

/**
 * What the newest probe means for a phone, as `{kind, note}`; `{null, null}` when the
 * verdict is good enough to stay quiet.
 *
 * `pending` is its own answer: the probe fired but has not been settled yet, so there is
 * nothing to say either way. `behind` ignores a merge younger than the build grace — the
 * push run already covers that window.
 */
create or replace function public.deploy_health_alert_kind()
returns text[]
language plpgsql
security definer
set search_path = public
as $$
declare
  p record;
  unknown_run integer;
begin
  select * into p
  from public.deploy_health_probes
  order by fired_at desc
  limit 1;

  -- The probe job stopping is the one failure the probe cannot report on itself.
  if p.id is null or p.fired_at < now() - interval '2 hours' then
    return array[
      'stale_probe',
      case
        when p.id is null then 'the hourly probe has never run'
        else 'the last probe was '
          || round(extract(epoch from now() - p.fired_at) / 3600) || ' h ago'
      end
    ];
  end if;

  if p.settled_at is null then
    return array['pending', null::text];
  end if;

  if p.status = 'unreachable' then
    return array[
      'unreachable',
      coalesce(p.detail, 'production served no commit from /version.json')
    ];
  end if;

  if p.status = 'behind'
     and (
       p.main_committed_at is null
       or p.main_committed_at < now() - interval '45 minutes'
     ) then
    return array[
      'behind',
      coalesce(
        p.detail,
        'production serves ' || left(coalesce(p.deployed_commit, 'an unknown commit'), 7)
      )
    ];
  end if;

  if p.status = 'unknown' then
    select count(*) into unknown_run
    from (
      select status
      from public.deploy_health_probes
      where settled_at is not null
      order by fired_at desc
      limit 3
    ) recent
    where recent.status = 'unknown';

    if unknown_run >= 3 then
      return array['unknown', coalesce(p.detail, 'GitHub main could not be read')];
    end if;
  end if;

  return array[null::text, null::text];
end;
$$;

comment on function public.deploy_health_alert_kind() is
  'The alert a bad probe verdict warrants: stale_probe, unreachable, behind, unknown, pending, or nothing. Reads only the probe row; no token, no content.';

/**
 * The JSON body one channel shape at a time, so a single Vault URL works for the common
 * endpoints: Discord and ntfy reject a bare Slack-style body, Slack and Google Chat ignore
 * the extra keys.
 */
create or replace function public.deploy_alert_body(p_url text, p_message text)
returns jsonb
language sql
immutable
as $$
  select case
    when p_url like '%discord.com/api/webhooks/%' then
      jsonb_build_object('content', p_message)
    when position('ntfy' in p_url) > 0 then
      jsonb_build_object(
        'topic', split_part(regexp_replace(p_url, '^.*/', ''), '?', 1),
        'title', 'Deploy health',
        'message', p_message,
        'priority', 5,
        'tags', jsonb_build_array('rotating_light')
      )
    else
      jsonb_build_object('text', p_message)
  end;
$$;

comment on function public.deploy_alert_body(text,text) is
  'Formats one deploy-health message for the webhook URL family it is sent to (Discord, ntfy, or a Slack-style JSON body). Pure: no I/O, no token.';

/**
 * Turn the latest probe verdict into a message someone actually receives.
 *
 * Runs every five minutes, so a bad verdict posted by the :47 probe and settled by :50 is
 * delivered by :53. The previous delivery is settled first, so a webhook that rejects the
 * message is a visible `failed` row rather than a `queued` one forever.
 */
create or replace function public.alert_deploy_health()
returns text
language plpgsql
security definer
set search_path = public, net, vault
as $$
declare
  verdict text[];
  out_kind text;
  note text;
  message text;
  url text;
  -- Not `request_id`: that would shadow the column of the same name in the delete below.
  req bigint;
  last_kind text;
  last_status text;
  last_at timestamptz;
  cooldown interval;
  deployed_status text;
  site text := 'https://kryla-dobra-vnutrishnoho-svitu.vercel.app';
begin
  update public.deploy_health_alerts a
  set http_status = r.status_code,
      status = case when r.status_code between 200 and 299 then 'sent' else 'failed' end
  from net._http_response r
  where a.request_id = r.id
    and a.status = 'queued';

  delete from net._http_response
  where id in (
    select request_id from public.deploy_health_alerts
    where request_id is not null and status <> 'queued'
  );

  verdict := public.deploy_health_alert_kind();
  out_kind := verdict[1];
  note := verdict[2];

  if out_kind = 'pending' then
    return 'pending';
  end if;

  -- The last message that actually left the database decides whether this one is a repeat
  -- and whether an incident is open to be closed.
  select a.kind, a.status, a.attempted_at into last_kind, last_status, last_at
  from public.deploy_health_alerts a
  where a.status <> 'no_channel'
  order by a.attempted_at desc
  limit 1;

  if out_kind is null then
    -- Only a probe that is actually in sync closes an incident: a fresh merge that is
    -- still building, or a single unreadable GitHub answer, is neither a recovery nor a
    -- reason to buzz a phone.
    select p.status into deployed_status
    from public.deploy_health_probes p
    where p.settled_at is not null
    order by p.fired_at desc
    limit 1;

    if deployed_status is distinct from 'in_sync'
       or last_kind is null
       or last_kind = 'recovered'
       or last_at < now() - interval '7 days' then
      return 'quiet';
    end if;

    out_kind := 'recovered';
    message := '[deploy-health] Production is back in sync with main. ' || site;
  else
    cooldown := case
      when last_status = 'failed' then interval '30 minutes'
      else interval '6 hours'
    end;

    if last_kind = out_kind and last_at > now() - cooldown then
      return 'recent';
    end if;

    message := '[deploy-health] ' || out_kind || ': ' || note || '. ' || site;
  end if;

  select decrypted_secret into url
  from vault.decrypted_secrets
  where name = 'deploy_alert_webhook_url'
  limit 1;

  if url is null or length(trim(url)) = 0 then
    if not exists (
      select 1 from public.deploy_health_alerts
      where status = 'no_channel' and attempted_at > now() - interval '6 hours'
    ) then
      insert into public.deploy_health_alerts (kind, status, detail)
      values (out_kind, 'no_channel', 'vault secret deploy_alert_webhook_url is not set');
    end if;
    return 'no_channel';
  end if;

  url := trim(url);

  req := net.http_post(
    url := url,
    body := public.deploy_alert_body(url, message),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'User-Agent', 'tykhe-mistse-deploy-alert'
    ),
    timeout_milliseconds := 8000
  );

  insert into public.deploy_health_alerts (kind, status, detail, request_id)
  values (out_kind, 'queued', message, req);

  -- A handful of rows a month, but still ages out.
  delete from public.deploy_health_alerts where attempted_at < now() - interval '90 days';

  return out_kind;
end;
$$;

comment on function public.alert_deploy_health() is
  'Posts the latest probe verdict to the Vault webhook deploy_alert_webhook_url (alert, reminder, or recovery), and settles the previous delivery. Returns quiet, pending, recent, no_channel, or the alert kind. No token, no page content.';

-- Only the cron job (as the owner) may act; nothing the browser can call sends messages.
revoke all on function public.alert_deploy_health() from public;
revoke all on function public.alert_deploy_health() from anon;
revoke all on function public.alert_deploy_health() from authenticated;
revoke all on function public.deploy_health_alert_kind() from public;
revoke all on function public.deploy_health_alert_kind() from anon;
revoke all on function public.deploy_health_alert_kind() from authenticated;
revoke all on function public.deploy_alert_body(text,text) from public;
revoke all on function public.deploy_alert_body(text,text) from anon;
revoke all on function public.deploy_alert_body(text,text) from authenticated;

/**
 * The probe verdict plus whether it can reach anyone.
 *
 * The alert columns are aggregates: whether a webhook is configured at all (a boolean — the
 * URL itself never leaves the database) and the last attempt's kind, outcome and time.
 */
create or replace view public.deploy_health_probe_health as
select
  (select count(*) from public.deploy_health_probes
    where fired_at > now() - interval '24 hours') as probes_24h,
  (select count(*) from public.deploy_health_probes
    where settled_at is not null and status = 'in_sync'
      and fired_at > now() - interval '24 hours') as in_sync_24h,
  (select count(*) from public.deploy_health_probes where settled_at is null) as pending,
  (select fired_at from public.deploy_health_probes
    order by fired_at desc limit 1) as last_probe_at,
  (select status from public.deploy_health_probes
    where settled_at is not null order by fired_at desc limit 1) as last_status,
  (select settled_at from public.deploy_health_probes
    where settled_at is not null order by fired_at desc limit 1) as last_checked_at,
  (select deployed_commit from public.deploy_health_probes
    where settled_at is not null order by fired_at desc limit 1) as last_deployed_commit,
  (select main_commit from public.deploy_health_probes
    where settled_at is not null order by fired_at desc limit 1) as last_main_commit,
  (select main_committed_at from public.deploy_health_probes
    where settled_at is not null order by fired_at desc limit 1) as last_main_committed_at,
  (select detail from public.deploy_health_probes
    where settled_at is not null order by fired_at desc limit 1) as last_detail,
  exists (
    select 1 from vault.decrypted_secrets where name = 'deploy_alert_webhook_url'
  ) as alert_channel,
  (select attempted_at from public.deploy_health_alerts
    order by attempted_at desc limit 1) as last_alert_at,
  (select status from public.deploy_health_alerts
    order by attempted_at desc limit 1) as last_alert_status,
  (select kind from public.deploy_health_alerts
    order by attempted_at desc limit 1) as last_alert_kind;

comment on view public.deploy_health_probe_health is
  'Last settled hourly production probe, the day''s counts, and whether an alert webhook can deliver a bad verdict. No content, no account data, no token, and never the webhook URL itself.';

grant select on public.deploy_health_probe_health to anon, authenticated;

-- Every five minutes at :03, just after each `deploy-health-probe-settle` pass at */5, so a
-- verdict recorded at :50 is delivered by :53. A separate cron entry from the probe jobs: if
-- the probe stops, this job is still running to say so.
do $$
begin
  perform cron.schedule(
    'deploy-health-alert',
    '3-58/5 * * * *',
    'select public.alert_deploy_health()'
  );
end
$$;
