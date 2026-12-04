-- The published address, in one place.
--
-- The probe and the four alert functions each carried the origin as a string literal, so
-- moving to a custom domain meant editing every copy and hoping none was missed. They now
-- ask this function, and the app and the deploy scripts have their own single value
-- (src/content/site-url.ts and scripts/site-url.mjs), so a domain switch is one edit per
-- layer instead of fourteen edits.
--
-- IMMUTABLE because it is a constant: it may be inlined by the planner, is safe in an
-- index, and the alert functions can call it from a definer context without extra grants.

create or replace function public.deploy_site_url()
returns text
language sql
immutable
as $body$ select 'https://kryla-dobra-vnutrishnoho-svitu.vercel.app'::text $body$;

comment on function public.deploy_site_url() is
  'The one canonical origin the probe and alert messages point at. Change it here, not in the function bodies that call it.';

revoke all on function public.deploy_site_url() from public, anon, authenticated;

-- The probe, the two alert functions and the watcher/canary, redefined to ask
-- deploy_site_url() instead of repeating the address. Signatures, security, search_path
-- and comments are unchanged, so the schema contract, the generated types and the cron
-- jobs keep pointing at the same objects.

create or replace function public.fire_deploy_health_probe()
returns bigint
language plpgsql
security definer
set search_path = public, net
as $body$
declare
  probe_id bigint;
  paths text[] := array['/', '/world', '/story', '/games', '/clouds', '/resources'];
  markers text[] := array[
    '<title>Тихе Місце',
    '<title>Мапа світу',
    '<title>Казка для мене',
    '<title>Ігри',
    '<title>Королівство хмар',
    '<title>Ресурси для батьків'
  ];
  route_ids bigint[] := '{}';
  i integer;
begin
  insert into public.deploy_health_probes (status) values ('pending')
  returning id into probe_id;

  update public.deploy_health_probes
  set production_request_id = net.http_get(
    url := public.deploy_site_url() || '/version.json'
      || '?deploy-check=' || extract(epoch from clock_timestamp())::bigint,
    headers := jsonb_build_object(
      'Cache-Control', 'no-cache',
      'User-Agent', 'tykhe-mistse-deploy-health'
    ),
    timeout_milliseconds := 10000
  )
  where id = probe_id;

  update public.deploy_health_probes
  set main_request_id = net.http_get(
    url := 'https://api.github.com/repos/megsworkresources-cmd/kryla-dobra-vnutrishnoho-svitu/commits/main',
    headers := jsonb_build_object(
      'Accept', 'application/vnd.github+json',
      'X-GitHub-Api-Version', '2022-11-28',
      'User-Agent', 'tykhe-mistse-deploy-health'
    ),
    timeout_milliseconds := 10000
  )
  where id = probe_id;

  for i in 1 .. array_length(paths, 1) loop
    route_ids := route_ids || net.http_get(
      url := public.deploy_site_url() || paths[i],
      headers := jsonb_build_object(
        'Cache-Control', 'no-cache',
        'Accept-Encoding', 'identity',
        'User-Agent', 'tykhe-mistse-deploy-health'
      ),
      timeout_milliseconds := 10000
    );
  end loop;

  update public.deploy_health_probes
  set route_paths = paths,
      route_markers = markers,
      route_request_ids = route_ids
  where id = probe_id;

  -- The job that would notice an alert job stopping only ran on a push; this runs it here,
  -- every quarter-hour, under the job whose own death is already reported as stale_probe.
  perform public.alert_alert_jobs();

  return probe_id;
end;
$body$;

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
  drill boolean;
  site text := public.deploy_site_url();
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

  -- Only the drill writes a probe detail that starts this way.
  drill := coalesce(note like 'drill:%', false);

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
    message := case when drill then '[drill] ' else '' end
      || '[deploy-health] Production is back in sync with main. ' || site;
  else
    cooldown := case
      when last_status = 'failed' then interval '30 minutes'
      else interval '6 hours'
    end;

    if last_kind = out_kind and last_at > now() - cooldown then
      return 'recent';
    end if;

    message := case when drill then '[drill] ' else '' end
      || '[deploy-health] ' || out_kind || ': ' || note || '. ' || site;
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

  -- A JSON publish is parsed only at ntfy's root URL; the topic stays in the stored URL
  -- for deploy_alert_body to read. Slack, Discord and Google Chat use the URL as stored.
  target := case
    when position('ntfy' in webhook) > 0
      then regexp_replace(webhook, '^(https?://[^/]+).*$', '\1')
    else webhook
  end;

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
  drill boolean;
  site text := public.deploy_site_url();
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

  -- The drill counts its synthetic reports against a route the app cannot claim, and
  -- `client_error_alert_kind()` names it in the note.
  drill := position('__drill' in note) > 0;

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
  message := case when drill then '[drill] ' else '' end
    || '[client-errors] ' || note || '. ' || site;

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

create or replace function public.alert_alert_jobs()
returns text
language plpgsql
security definer
set search_path = public, net, vault
as $body$
declare
  site text := public.deploy_site_url();
  problems text[] := '{}';
  jobname text;
  stalled text;
  url text;
  target text;
  message text;
  req bigint;
  canary_status text;
  canary_http integer;
  canary_at timestamptz;
begin
  -- Settle the previous delivery and forget its pg_net row, like every alert function.
  update public.deploy_alert_canaries c
  set http_status = r.status_code,
      status = case when r.status_code between 200 and 299 then 'sent' else 'failed' end
  from net._http_response r
  where c.request_id = r.id and c.status = 'queued';
  delete from net._http_response
  where id in (
    select request_id from public.deploy_alert_canaries
    where request_id is not null and status <> 'queued'
  );

  -- The heartbeat goes first: a run that finds something to report is still a run.
  insert into public.deploy_alert_canaries (kind, status) values ('watch', 'quiet');

  -- Four heartbeat rows an hour still age out, including on the quiet path below.
  delete from public.deploy_alert_canaries where attempted_at < now() - interval '30 days';

  foreach jobname in array array['deploy-health-alert', 'client-error-alert'] loop
    stalled := public.alert_job_stalled(jobname, interval '20 minutes');
    if stalled is not null then
      problems := problems || stalled;
    end if;
  end loop;

  stalled := public.alert_job_stalled('deploy-alert-canary');
  if stalled is not null then
    problems := problems || stalled;
  end if;

  select c.status, c.http_status, c.attempted_at
  into canary_status, canary_http, canary_at
  from public.deploy_alert_canaries c
  where c.kind = 'canary'
  order by c.attempted_at desc
  limit 1;

  if canary_at is not null then
    if canary_at < now() - interval '8 days' then
      problems := problems
        || format(
          'the weekly canary last posted %s days ago',
          round(extract(epoch from now() - canary_at) / 86400)
        );
    elsif canary_at > now() - interval '2 days' then
      -- Only a fresh failure is reported: the next canary is a week away, and a stale
      -- failed row would otherwise repeat every six hours until it ran again.
      if canary_status = 'failed' then
        problems := problems
          || format(
            'the weekly canary was rejected (HTTP %s)',
            coalesce(canary_http::text, 'nothing')
          );
      elsif canary_status = 'no_channel' then
        problems := problems || 'the weekly canary found no webhook to post to';
      end if;
    end if;
  end if;

  if coalesce(array_length(problems, 1), 0) = 0 then
    return 'quiet';
  end if;

  if exists (
    select 1 from public.deploy_alert_canaries
    where kind = 'alert_jobs' and attempted_at > now() - interval '6 hours'
  ) then
    return 'recent';
  end if;

  select decrypted_secret into url
  from vault.decrypted_secrets
  where name = 'deploy_alert_webhook_url'
  limit 1;

  if url is null or length(trim(url)) = 0 then
    insert into public.deploy_alert_canaries (kind, status, detail)
    values ('alert_jobs', 'no_channel', array_to_string(problems, '; '));
    return 'no_channel';
  end if;

  url := trim(url);

  -- A JSON publish is parsed only at ntfy's root URL; the topic stays in the stored URL
  -- for deploy_alert_body to read. Slack, Discord and Google Chat use it as stored.
  target := case
    when position('ntfy' in url) > 0
      then regexp_replace(url, '^(https?://[^/]+).*$', '\1')
    else url
  end;

  message := '[alert-jobs] ' || array_to_string(problems, '; ') || '. ' || site;

  req := net.http_post(
    url := target,
    body := public.deploy_alert_body(url, message),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'User-Agent', 'tykhe-mistse-alert-jobs'
    ),
    timeout_milliseconds := 8000
  );

  insert into public.deploy_alert_canaries (kind, status, detail, request_id)
  values ('alert_jobs', 'queued', message, req);

  return 'sent';
end;
$body$;

create or replace function public.alert_webhook_canary()
returns text
language plpgsql
security definer
set search_path = public, net, vault
as $body$
declare
  site text := public.deploy_site_url();
  url text;
  target text;
  message text;
  req bigint;
begin
  update public.deploy_alert_canaries c
  set http_status = r.status_code,
      status = case when r.status_code between 200 and 299 then 'sent' else 'failed' end
  from net._http_response r
  where c.request_id = r.id and c.status = 'queued';
  delete from net._http_response
  where id in (
    select request_id from public.deploy_alert_canaries
    where request_id is not null and status <> 'queued'
  );

  select decrypted_secret into url
  from vault.decrypted_secrets
  where name = 'deploy_alert_webhook_url'
  limit 1;

  if url is null or length(trim(url)) = 0 then
    insert into public.deploy_alert_canaries (kind, status, detail)
    values ('canary', 'no_channel', 'vault secret deploy_alert_webhook_url is not set');
    return 'no_channel';
  end if;

  url := trim(url);
  target := case
    when position('ntfy' in url) > 0
      then regexp_replace(url, '^(https?://[^/]+).*$', '\1')
    else url
  end;

  message := '[canary] The alert webhook still accepts a message (weekly check). '
    || 'No incident: this one is sent while the site is healthy. ' || site;

  req := net.http_post(
    url := target,
    body := public.deploy_alert_body(url, message),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'User-Agent', 'tykhe-mistse-alert-canary'
    ),
    timeout_milliseconds := 8000
  );

  insert into public.deploy_alert_canaries (kind, status, detail, request_id)
  values ('canary', 'queued', message, req);

  return 'sent';
end;
$body$;
