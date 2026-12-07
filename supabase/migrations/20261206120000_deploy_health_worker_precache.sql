-- A current commit with working pages can still have no offline app.
--
-- The probe fetches `/version.json`, main's head and six pages, so it catches a deploy that
-- never shipped and a route that stopped rendering. It could not catch the failure this
-- project spent three pull requests on: a build that ships the *preview* worker to
-- production. That worker answers every page and leaves `/version.json` untouched, so all
-- seven checks pass while offline reopening is silently dead — the one thing the offline
-- work exists to provide, and invisible until a child opens the app with no network.
--
-- One more GET closes it: `/sw.js`, required to answer 200 with a precache that still lists
-- `offline.html` and `manifest.webmanifest`. The markers are quoted (`"offline.html"`), so
-- the worker's own `fallbackURL:"/offline.html"` does not satisfy the check by itself: the
-- file has to be in the installed precache manifest, not merely named somewhere in the
-- script.
--
-- No new columns. The check is one more (path, marker) requirement in the arrays the route
-- check already stores and settles, with both markers pointing at the same `/sw.js`
-- response. That keeps the table, `supabase/schema-contract.json` and the generated
-- Supabase types unchanged — the deployed schema stays in step without a column migration.
--
-- Still no token: `/sw.js` is public like the pages. One request every fifteen minutes
-- instead of none, against the same cache-busting rule as `/version.json`, so a cached
-- healthy copy cannot outlive the deploy that broke it.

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
  worker_id bigint;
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
      -- No query param: this is the URL a child opens.
      url := public.deploy_site_url() || paths[i],
      headers := jsonb_build_object(
        'Cache-Control', 'no-cache',
        'Accept-Encoding', 'identity',
        'User-Agent', 'tykhe-mistse-deploy-health'
      ),
      timeout_milliseconds := 10000
    );
  end loop;

  -- The worker is one download with two markers: the second entry settles against the
  -- response the first requested. Appended after the page loop so each page above still
  -- has exactly one request.
  worker_id := net.http_get(
    url := public.deploy_site_url() || '/sw.js'
      || '?deploy-check=' || extract(epoch from clock_timestamp())::bigint,
    headers := jsonb_build_object(
      'Cache-Control', 'no-cache',
      'Accept-Encoding', 'identity',
      'User-Agent', 'tykhe-mistse-deploy-health'
    ),
    timeout_milliseconds := 10000
  );
  paths := paths || array['/sw.js', '/sw.js'];
  markers := markers || array['"offline.html"', '"manifest.webmanifest"'];
  route_ids := route_ids || array[worker_id, worker_id];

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

comment on function public.fire_deploy_health_probe() is
  'Quarter-hourly pg_net probe of production /version.json, GitHub commits/main, the home, world, story, games, clouds and resources pages, and /sw.js''s precache of offline.html and manifest.webmanifest. Returns the probe row id; no token, no page content stored.';

create or replace function public.settle_deploy_health_probes()
returns integer
language plpgsql
security definer
set search_path = public, net
as $body$
declare
  probe record;
  production_status integer;
  production_body text;
  github_status integer;
  github_body text;
  deployed text;
  head text;
  committed_at timestamptz;
  verdict text;
  note text;
  settled integer := 0;
  route_status integer;
  route_body text;
  -- Not `route_http`: that would shadow the column of the same name in the update below.
  route_codes integer[];
  route_failures text[];
  route_failure text;
  i integer;
begin
  for probe in
    select * from public.deploy_health_probes
    where settled_at is null
      and fired_at < now() - interval '15 seconds'
    order by fired_at
    limit 20
    for update skip locked
  loop
    production_status := null;
    production_body := null;
    github_status := null;
    github_body := null;
    route_codes := '{}';
    route_failures := '{}';

    if probe.production_request_id is not null then
      select r.status_code, r.content into production_status, production_body
      from net._http_response r
      where r.id = probe.production_request_id;
    end if;

    if probe.main_request_id is not null then
      select r.status_code, r.content into github_status, github_body
      from net._http_response r
      where r.id = probe.main_request_id;
    end if;

    -- pg_net answers in about a second; a minute of silence means the worker never did.
    if probe.fired_at > now() - interval '2 minutes'
       and (
         production_status is null
         or github_status is null
         or exists (
           select 1
           from unnest(coalesce(probe.route_request_ids, '{}'::bigint[])) as waiting(id)
           where not exists (select 1 from net._http_response r where r.id = waiting.id)
         )
       ) then
      continue;
    end if;

    deployed := null;
    if production_status = 200 then
      begin
        deployed := nullif(trim(production_body::jsonb ->> 'commit'), '');
      exception when others then
        deployed := null;
      end;
      if deployed is not null and deployed !~* '^[0-9a-f]{7,40}$' then
        deployed := null;
      end if;
    end if;

    head := null;
    committed_at := null;
    if github_status = 200 then
      begin
        head := nullif(trim(github_body::jsonb ->> 'sha'), '');
        committed_at := (github_body::jsonb #>> '{commit,committer,date}')::timestamptz;
      exception when others then
        head := null;
        committed_at := null;
      end;
      if head is not null and head !~* '^[0-9a-f]{7,40}$' then
        head := null;
      end if;
    end if;

    if probe.route_request_ids is not null then
      for i in 1 .. array_length(probe.route_request_ids, 1) loop
        route_status := null;
        route_body := null;

        select r.status_code, r.content into route_status, route_body
        from net._http_response r
        where r.id = probe.route_request_ids[i];

        route_codes := route_codes || route_status;

        if route_status is distinct from 200 then
          -- Both /sw.js markers read one response, so a failed download names itself once.
          route_failure := format(
            'production %s answered %s',
            probe.route_paths[i],
            coalesce(route_status::text, 'nothing')
          );
          if not (route_failure = any (route_failures)) then
            route_failures := route_failures || route_failure;
          end if;
        elsif position(probe.route_markers[i] in coalesce(route_body, '')) = 0 then
          -- "Rendered without its marker" would be nonsense for the worker script.
          route_failures := route_failures || case
            when probe.route_paths[i] = '/sw.js'
              then format('production /sw.js does not precache %s', probe.route_markers[i])
            else format('production %s rendered without its marker', probe.route_paths[i])
          end;
        end if;
      end loop;
    end if;

    if production_status is distinct from 200 or deployed is null then
      verdict := 'unreachable';
      note := format(
        'production /version.json answered %s%s',
        coalesce(production_status::text, 'nothing'),
        case when production_body is null then '' else ' without a commit' end
      );
    elsif array_length(route_failures, 1) > 0 then
      -- Worse than a stale deploy and just as certain: the commit shipped, the page did not.
      verdict := 'broken';
      note := array_to_string(route_failures, '; ');
    elsif github_status is distinct from 200 or head is null then
      verdict := 'unknown';
      note := format(
        'GitHub commits/main answered %s%s',
        coalesce(github_status::text, 'nothing'),
        case when github_status in (403, 429) then ' (unauthenticated rate limit)' else '' end
      );
    elsif lower(head) like lower(deployed) || '%'
       or lower(deployed) like lower(head) || '%' then
      verdict := 'in_sync';
      note := null;
    else
      verdict := 'behind';
      note := format('production serves %s, main is %s', left(deployed, 7), left(head, 7));
    end if;

    update public.deploy_health_probes
    set settled_at = now(),
        status = verdict,
        production_http = production_status,
        github_http = github_status,
        deployed_commit = deployed,
        main_commit = head,
        main_committed_at = committed_at,
        detail = note,
        route_http = route_codes
    where id = probe.id;

    delete from net._http_response
    where id = probe.production_request_id
       or id = probe.main_request_id
       or id = any (probe.route_request_ids);

    settled := settled + 1;
  end loop;

  -- One row an hour is nothing next to the app's own data, but it still ages out.
  delete from public.deploy_health_probes where fired_at < now() - interval '30 days';

  return settled;
end;
$body$;

comment on function public.settle_deploy_health_probes() is
  'Compares a probe''s pg_net answers into in_sync, behind, unreachable, unknown or broken, including whether /sw.js still precaches offline.html and manifest.webmanifest, then deletes those responses. Returns how many probes it closed.';
