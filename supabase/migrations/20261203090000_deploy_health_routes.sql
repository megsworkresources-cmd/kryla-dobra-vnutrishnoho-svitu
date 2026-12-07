-- A current commit is not the same as a working page.
--
-- The hourly probe compares production's `/version.json` with main's head, so it answers
-- "is the live site the commit main says it is". It cannot answer "does that commit still
-- render": an SSR bundle that throws, a missing chunk, a bad import or a Nitro regression
-- ships a commit that is exactly main's head and a page that answers 500 — and the probe
-- settled `in_sync` while a child was looking at an error screen.
--
-- Two public GETs an hour close that: the home page and the world map, each required to
-- answer 200 with that page's own `<title>` still in the HTML. A route that answers
-- otherwise settles `broken`, a verdict `deploy-health-alert` delivers like any other, and
-- the note names the page and what it answered.
--
-- The marker is the page's title rather than a heading, because the shared navigation
-- repeats every page name on every route: a marker taken from a heading would also be
-- found on a broken page. A title is rendered by the route itself, so its absence means
-- that route did not render. `Accept-Encoding: identity` keeps the HTML uncompressed, so
-- the check reads text rather than gzip bytes.
--
-- Still no token: both pages are public. The probe makes four requests an hour instead of
-- two, which is nothing against GitHub's unauthenticated limit.

alter table public.deploy_health_probes
  add column if not exists route_paths text[],
  add column if not exists route_markers text[],
  add column if not exists route_request_ids bigint[],
  add column if not exists route_http integer[];

comment on column public.deploy_health_probes.route_paths is
  'The pages this probe fetched, in request order, with route_markers and route_request_ids aligned by position; empty on probes from before route checks.';

-- The verdict set gains `broken`: the commit is right, a page is not.
alter table public.deploy_health_probes
  drop constraint if exists deploy_health_probes_status_check,
  add constraint deploy_health_probes_status_check check (
    status in ('pending', 'in_sync', 'behind', 'unreachable', 'unknown', 'broken')
  );

alter table public.deploy_health_alerts
  drop constraint if exists deploy_health_alerts_kind_check,
  add constraint deploy_health_alerts_kind_check check (
    kind in ('behind', 'unreachable', 'unknown', 'stale_probe', 'recovered', 'broken')
  );

/**
 * Ask production, main and two real pages, once per hour.
 *
 * The row is written first so a request that never gets an id is still visible as a probe
 * that fired without answering, rather than vanishing. The routes and their markers are
 * stored on the row, so settling needs no second copy of this list and an old row explains
 * what it checked.
 */
create or replace function public.fire_deploy_health_probe()
returns bigint
language plpgsql
security definer
set search_path = public, net
as $body$
declare
  probe_id bigint;
  paths text[] := array['/', '/world'];
  markers text[] := array['<title>Тихе Місце', '<title>Мапа світу'];
  route_ids bigint[] := '{}';
  i integer;
begin
  insert into public.deploy_health_probes (status) values ('pending')
  returning id into probe_id;

  update public.deploy_health_probes
  set production_request_id = net.http_get(
    -- The cache buster is what stops a cached copy from reporting an older commit.
    url := 'https://kryla-dobra-vnutrishnoho-svitu.vercel.app/version.json'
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
    -- Public, unauthenticated: the repository is public, so no token is involved.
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
      url := 'https://kryla-dobra-vnutrishnoho-svitu.vercel.app' || paths[i],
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

  return probe_id;
end;
$body$;

comment on function public.fire_deploy_health_probe() is
  'Hourly pg_net probe of production /version.json, GitHub commits/main, and the home and world pages. Returns the probe row id; no token, no page content stored.';

/**
 * Compare the answers and close the probe.
 *
 * pg_net stores every response in `net._http_response`; a probe is settled once all of them
 * are there, or, after two minutes, with whatever arrived — a production that never answers
 * is the failure this exists to name. The responses are then deleted, because nothing else
 * reads them and the table would otherwise grow by four rows an hour forever.
 */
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
          route_failures := route_failures || format(
            'production %s answered %s',
            probe.route_paths[i],
            coalesce(route_status::text, 'nothing')
          );
        elsif position(probe.route_markers[i] in coalesce(route_body, '')) = 0 then
          route_failures := route_failures
            || format('production %s rendered without its marker', probe.route_paths[i]);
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
  'Compares an hourly probe''s pg_net answers into in_sync, behind, unreachable, unknown or broken, then deletes those responses. Returns how many probes it closed.';

/**
 * What the newest probe means for a phone, as `{kind, note}`; `{null, null}` when the
 * verdict is good enough to stay quiet.
 *
 * `pending` is its own answer: the probe fired but has not been settled yet, so there is
 * nothing to say either way. `behind` ignores a merge younger than the build grace — the
 * push run already covers that window. `broken` is single-probe: a page that answers a 500
 * is not a verdict worth waiting an hour on.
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

  if p.status = 'broken' then
    return array[
      'broken',
      coalesce(p.detail, 'a page on production did not render')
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
  'The alert a bad probe verdict warrants: stale_probe, unreachable, broken, behind, unknown, pending, or nothing. Reads only the probe row; no token, no content.';
