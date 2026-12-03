-- A 200 is not a working page: only the browser can see the difference.
--
-- The deploy probe (`20261203090000`) renders pages on the server, so it settles `broken`
-- only when SSR itself fails. A chunk that 404s after a deploy, or a React tree that
-- throws while hydrating, still answers 200 with the shell and a crash screen or a
-- half-painted page inside it — invisible to UptimeRobot, to `/health.json` and to the
-- probe. The child sees it; nothing else does.
--
-- So the page reports itself. The inline chunk-recovery script and the root error
-- boundary (`src/lib/client-error-beacon.ts`) send exactly two things: one of two fixed
-- kinds — `chunk` when a module failed to load, `render` when the error boundary caught a
-- throw — and a route pattern such as `/clouds/$id`. The message, the stack, the query
-- string and anything a child typed never leave the device: a route is reduced to its
-- first lowercase page segment unless it is already a router pattern, and `/client-errors`
-- re-validates that rule before this function is called.
--
-- One report tells nobody anything: one child can hit one bad chunk. The rate is what
-- matters. `client_error_alert_kind` compares the last fifteen minutes against the hour
-- before it and asks for a real jump — at least ten reports and at least three times the
-- baseline — and `client-error-alert` posts that to the same Vault webhook
-- `deploy-health-alert` uses, at most once every six hours while it lasts.
--
-- What is stored is a counter, not an event log: one row per minute, kind and route, with
-- how many reports it held. No row describes a session, a page view or a person, and the
-- table cannot be used to reconstruct one.

create table if not exists public.client_error_events (
  bucket timestamptz not null,
  kind text not null check (kind in ('chunk', 'render')),
  route text not null,
  reports integer not null default 1 check (reports between 1 and 500),
  primary key (bucket, kind, route)
);

comment on table public.client_error_events is
  'Per-minute counts of client-side failures the page survived: a kind (chunk or render), an app route pattern, and how many reports that minute held. No message, stack, URL, account or child content.';

alter table public.client_error_events enable row level security;
revoke all on table public.client_error_events from anon, authenticated;

create table if not exists public.client_error_alerts (
  id bigint generated always as identity primary key,
  attempted_at timestamptz not null default now(),
  status text not null check (status in ('queued', 'sent', 'failed', 'no_channel')),
  detail text,
  request_id bigint,
  http_status integer
);

comment on table public.client_error_alerts is
  'One row per client-error alert the beacon tried to send: the aggregate message, whether the webhook accepted it, and the pg_net request id. No token, no page content, no account data.';

alter table public.client_error_alerts enable row level security;
revoke all on table public.client_error_alerts from anon, authenticated;

create index if not exists client_error_alerts_recent
  on public.client_error_alerts (attempted_at desc);

/**
 * Records one report into the minute it arrived in.
 *
 * Definer, because the table is closed to the browser roles: the anon key may call this
 * and nothing else. The caps are the point — at most four new counters a minute, because
 * only a new (minute, kind, route) opens a row, and an existing counter just adds one to
 * an integer. With a week of retention that bounds the table at roughly forty thousand
 * rows whatever anyone sends, so neither a crash loop nor someone poking the endpoint can
 * grow it. A refused new counter is dropped, not remembered: the alert is about magnitude,
 * and the routes that are already counting keep counting.
 */
create or replace function public.record_client_error(p_kind text, p_route text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  bucket_at timestamptz := date_trunc('minute', now());
  kind_value text;
  route_value text;
  fresh boolean;
begin
  kind_value := case when p_kind in ('chunk', 'render') then p_kind else null end;
  if kind_value is null then
    return;
  end if;

  -- The second validation: whatever the route sent, only an app-shaped path is stored.
  route_value := case
    when p_route ~ '^/[a-z0-9$/_.-]{0,64}$' then p_route
    else '/other'
  end;

  select not exists (
    select 1 from public.client_error_events
    where bucket = bucket_at and kind = kind_value and route = route_value
  ) into fresh;

  if fresh then
    if (
      select count(*) from public.client_error_events
      where bucket >= bucket_at - interval '1 minute'
    ) >= 4 then
      return;
    end if;
    delete from public.client_error_events where bucket < bucket_at - interval '7 days';
  end if;

  insert into public.client_error_events as e (bucket, kind, route)
  values (bucket_at, kind_value, route_value)
  on conflict (bucket, kind, route) do update
  set reports = least(e.reports + 1, 500);
end;
$$;

comment on function public.record_client_error(text,text) is
  'Adds one client-error report to its minute, kind and route counter, bounded to four new counters a minute and 500 reports per counter. Accepts only the two kinds and an app route pattern; stores no text from the page.';

/**
 * Whether the current rate is a jump worth waking someone for, and the sentence to send.
 *
 * A steady trickle of children hitting one broken interaction is not news; a deploy that
 * breaks a chunk for everyone is. Ten reports in a quarter hour is the floor, and the
 * window must also be three times the hour before it, so a week of background noise does
 * not re-alert every time it wiggles. Returns null when there is nothing to say; the note
 * names kinds and at most two routes, all app-owned strings.
 */
create or replace function public.client_error_alert_kind()
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  window_start timestamptz := date_trunc('minute', now()) - interval '15 minutes';
  baseline_start timestamptz := date_trunc('minute', now()) - interval '75 minutes';
  recent integer;
  baseline numeric;
  kind_detail text;
  route_detail text;
begin
  select coalesce(sum(reports), 0) into recent
  from public.client_error_events
  where bucket >= window_start;

  -- The hour before the window, expressed as one fifteen-minute slice.
  select coalesce(sum(reports), 0) / 4.0 into baseline
  from public.client_error_events
  where bucket >= baseline_start
    and bucket < window_start;

  if recent < 10 or recent < 3 * baseline then
    return null;
  end if;

  select string_agg(kind || ' ' || total, ', ' order by total desc) into kind_detail
  from (
    select kind, sum(reports)::integer as total
    from public.client_error_events
    where bucket >= window_start
    group by kind
  ) kinds;

  select string_agg(route || ' ' || total, ', ' order by total desc) into route_detail
  from (
    select route, sum(reports)::integer as total
    from public.client_error_events
    where bucket >= window_start
    group by route
    order by sum(reports) desc
    limit 2
  ) routes;

  return recent || ' reports in 15 min (baseline ' || round(baseline) || '): '
    || coalesce(kind_detail, 'unknown kind')
    || coalesce(' on ' || route_detail, '');
end;
$$;

comment on function public.client_error_alert_kind() is
  'The message a jump in the client-error rate warrants — at least ten reports in fifteen minutes and three times the hour before — or null when the rate is ordinary. Reads aggregates only.';

/**
 * Delivers that message, once every six hours while it lasts.
 *
 * The same shape as `alert_deploy_health`: settle the previous delivery, respect a
 * cooldown, read the one webhook URL from Vault, record `no_channel` when it is missing
 * rather than going quiet, and delete the pg_net response it just consumed.
 */
create or replace function public.alert_client_errors()
returns text
language plpgsql
security definer
set search_path = public, net, vault
as $$
declare
  note text;
  message text;
  url text;
  req bigint;
  last_status text;
  last_at timestamptz;
  site text := 'https://kryla-dobra-vnutrishnoho-svitu.vercel.app';
begin
  update public.client_error_alerts a
  set http_status = r.status_code,
      status = case when r.status_code between 200 and 299 then 'sent' else 'failed' end
  from net._http_response r
  where a.request_id = r.id
    and a.status = 'queued';

  delete from net._http_response
  where id in (
    select request_id from public.client_error_alerts
    where request_id is not null and status <> 'queued'
  );

  note := public.client_error_alert_kind();
  if note is null then
    return 'quiet';
  end if;

  select a.status, a.attempted_at into last_status, last_at
  from public.client_error_alerts a
  where a.status <> 'no_channel'
  order by a.attempted_at desc
  limit 1;

  -- A failed webhook is retried sooner; a delivered one is not repeated for six hours.
  if last_status = 'failed' and last_at > now() - interval '30 minutes' then
    return 'recent';
  end if;
  if last_status in ('queued', 'sent') and last_at > now() - interval '6 hours' then
    return 'recent';
  end if;

  select decrypted_secret into url
  from vault.decrypted_secrets
  where name = 'deploy_alert_webhook_url'
  limit 1;

  if url is null or length(trim(url)) = 0 then
    if not exists (
      select 1 from public.client_error_alerts
      where status = 'no_channel' and attempted_at > now() - interval '6 hours'
    ) then
      insert into public.client_error_alerts (status, detail)
      values ('no_channel', 'vault secret deploy_alert_webhook_url is not set');
    end if;
    return 'no_channel';
  end if;

  url := trim(url);
  message := '[client-errors] ' || note || '. ' || site;

  req := net.http_post(
    url := url,
    body := public.deploy_alert_body(url, message),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'User-Agent', 'tykhe-mistse-client-errors'
    ),
    timeout_milliseconds := 8000
  );

  insert into public.client_error_alerts (status, detail, request_id)
  values ('queued', message, req);

  delete from public.client_error_alerts where attempted_at < now() - interval '90 days';

  return 'sent';
end;
$$;

comment on function public.alert_client_errors() is
  'Posts a client-error rate jump to the Vault webhook deploy_alert_webhook_url, at most once per six hours, and settles the previous delivery. Returns quiet, recent, no_channel, or sent. No token, no page content.';

-- Only the cron job (as the owner) may send messages; the page may only count itself.
revoke all on function public.alert_client_errors() from public;
revoke all on function public.alert_client_errors() from anon;
revoke all on function public.alert_client_errors() from authenticated;
revoke all on function public.client_error_alert_kind() from public;
revoke all on function public.client_error_alert_kind() from anon;
revoke all on function public.client_error_alert_kind() from authenticated;
revoke all on function public.record_client_error(text, text) from public;
grant execute on function public.record_client_error(text, text) to anon, authenticated;

-- Every five minutes at :01, clear of the deploy alert at :03 and the probe settle at :05.
do $cron$
begin
  if exists (select 1 from cron.job where jobname = 'client-error-alert') then
    perform cron.unschedule('client-error-alert');
  end if;
  perform cron.schedule(
    'client-error-alert',
    '1-56/5 * * * *',
    $job$select public.alert_client_errors()$job$
  );
end
$cron$;
