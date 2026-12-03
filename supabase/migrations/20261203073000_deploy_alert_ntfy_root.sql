-- The alert reached ntfy, but the phone showed the request instead of the message.
--
-- `20261203070000` posted the JSON body `deploy_alert_body` builds to whatever URL the
-- owner stored. ntfy parses a JSON publish only at its **root** URL
-- (https://docs.ntfy.sh/publish: "To publish as JSON, you must PUT/POST to the ntfy root
-- URL, not to the topic URL"): a JSON body posted to `https://ntfy.sh/<topic>` is stored
-- verbatim as the message text, so the notification read
--
--   {"tags": ["rotating_light"], "title": "Deploy health", "topic": "…", …}
--
-- instead of one line. The body itself was right — the URL it went to was not. `deploy_alert_url`
-- moves an ntfy webhook to its root; every other endpoint is posted to unchanged.
--
-- The notification itself carried no secret either way: the body is a short line with
-- a commit sha and the site URL.

/**
 * Where the alert is actually POSTed: the bare ntfy host, so ntfy reads the JSON body as
 * a publish; anything else exactly as the owner stored it.
 */
create or replace function public.deploy_alert_url(p_url text)
returns text
language sql
immutable
as $$
  select case
    when position('ntfy' in p_url) > 0
      then regexp_replace(p_url, '^(https?://[^/]+).*$', '\1')
    else p_url
  end;
$$;

comment on function public.deploy_alert_url(text) is
  'The URL a deploy-health alert is posted to: the bare ntfy host for the JSON publish ntfy only parses there, otherwise the stored webhook URL. Pure: no I/O, no token.';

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
  webhook text;
  target text;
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

  select decrypted_secret into webhook
  from vault.decrypted_secrets
  where name = 'deploy_alert_webhook_url'
  limit 1;

  if webhook is null or length(trim(webhook)) = 0 then
    if not exists (
      select 1 from public.deploy_health_alerts
      where status = 'no_channel' and attempted_at > now() - interval '6 hours'
    ) then
      insert into public.deploy_health_alerts (kind, status, detail)
      values (out_kind, 'no_channel', 'vault secret deploy_alert_webhook_url is not set');
    end if;
    return 'no_channel';
  end if;

  webhook := trim(webhook);
  target := public.deploy_alert_url(webhook);

  req := net.http_post(
    url := target,
    body := public.deploy_alert_body(webhook, message),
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

revoke all on function public.deploy_alert_url(text) from public;
revoke all on function public.deploy_alert_url(text) from anon;
revoke all on function public.deploy_alert_url(text) from authenticated;
revoke all on function public.alert_deploy_health() from public;
revoke all on function public.alert_deploy_health() from anon;
revoke all on function public.alert_deploy_health() from authenticated;

comment on function public.deploy_alert_body(text,text) is
  'Formats one deploy-health message for the webhook URL family it is sent to (Discord, ntfy, or a Slack-style JSON body). ntfy reads a JSON body only at its root URL, which deploy_alert_url supplies. Pure: no I/O, no token.';
