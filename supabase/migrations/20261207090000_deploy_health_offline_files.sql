-- The probe proved the worker *names* the offline files; it never fetched them.
--
-- `20261206120000` requires production's `/sw.js` to still precache `offline.html` and
-- `manifest.webmanifest`, which is what catches a build that shipped the preview kill
-- switch. It leaves the neighbouring failure open: a worker whose precache entries 404.
-- Workbox records a failed entry and still installs, so every page answers, `/version.json`
-- is current and `/sw.js` still names both files while an offline navigation falls back to a
-- page that cannot be fetched — and a missing manifest also breaks the home-screen entry
-- that points at it.
--
-- Two more GETs close it, on the exact URLs the worker resolves (no cache buster: this is
-- what a device asks for). `/offline.html` must answer 200 carrying its `<title>Без мережі`,
-- and `/manifest.webmanifest` must answer 200 carrying its `"short_name"`, so an SPA
-- fallback returning the app shell, a redirect to the home page or an empty 200 all fail
-- instead of passing as a working offline app.
--
-- No new columns: these are two more (path, marker) entries in the arrays the route check
-- already stores and settles, so the table, `supabase/schema-contract.json` and the
-- generated types stay unchanged. Eleven requests every quarter-hour instead of nine, still
-- no token — both files are public like the pages.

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
  offline_id bigint;
  manifest_id bigint;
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

  -- The files the worker precaches, fetched at the URLs it resolves: naming a file is not
  -- serving it, and a precache entry that 404s installs as a failed entry. Appended after
  -- the page loop so each page above still has exactly one request.
  offline_id := net.http_get(
    url := public.deploy_site_url() || '/offline.html',
    headers := jsonb_build_object(
      'Cache-Control', 'no-cache',
      'Accept-Encoding', 'identity',
      'User-Agent', 'tykhe-mistse-deploy-health'
    ),
    timeout_milliseconds := 10000
  );
  manifest_id := net.http_get(
    url := public.deploy_site_url() || '/manifest.webmanifest',
    headers := jsonb_build_object(
      'Cache-Control', 'no-cache',
      'Accept-Encoding', 'identity',
      'User-Agent', 'tykhe-mistse-deploy-health'
    ),
    timeout_milliseconds := 10000
  );
  paths := paths || array['/offline.html', '/manifest.webmanifest'];
  markers := markers || array['<title>Без мережі', '"short_name"'];
  route_ids := route_ids || array[offline_id, manifest_id];

  -- The worker is one download with two markers: the second entry settles against the
  -- response the first requested.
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
  'Quarter-hourly pg_net probe of production /version.json, GitHub commits/main, the home, world, story, games, clouds and resources pages, the offline page and the web manifest themselves, and /sw.js''s precache of both. Returns the probe row id; no token, no page content stored.';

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
          -- "Rendered without its marker" would be nonsense for the worker script and for
          -- the two files the worker precaches, so each says what it actually served.
          route_failures := route_failures || case
            when probe.route_paths[i] = '/sw.js'
              then format('production /sw.js does not precache %s', probe.route_markers[i])
            when probe.route_paths[i] in ('/offline.html', '/manifest.webmanifest')
              then format(
                'production %s answered 200 without %s',
                probe.route_paths[i],
                probe.route_markers[i]
              )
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
  'Compares a probe''s pg_net answers into in_sync, behind, unreachable, unknown or broken, including whether /sw.js still precaches offline.html and manifest.webmanifest and whether both files themselves answer with their marker, then deletes those responses. Returns how many probes it closed.';
