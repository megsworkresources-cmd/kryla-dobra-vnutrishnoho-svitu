-- Six pages instead of two, because four child routes are where a deploy breaks first.
--
-- The route check added by `20261203090000` fetched the home page and the world map. That
-- covers the shell and the hub, but a child route can 404, throw in its loader or lose its
-- chunk while both of those still render: `/story`, `/games`, `/clouds` and `/resources`
-- are separate route modules with their own `head()` and their own imports, so neither page
-- says anything about them. Until now the only signal for those was ten client reports in
-- fifteen minutes from children who hit the failure — minutes to hours after the fact, and
-- only if enough of them loaded the page.
--
-- The same marker rule applies: each page is required to answer 200 with its own `<title>`
-- in the HTML. A title is rendered by the route itself and the shared navigation repeats
-- only page names, not titles, so a marker that is present means that route rendered.
--
-- The markers are the live titles as served today, verified against production before this
-- migration was written:
--
--   /            <title>Тихе Місце — світ, де можна бути собою
--   /world       <title>Мапа світу — Тихе Місце
--   /story       <title>Казка для мене — Тихе Місце
--   /games       <title>Ігри — Тихе Місце
--   /clouds      <title>Королівство хмар — Тихе Місце
--   /resources   <title>Ресурси для батьків — Тихе Місце
--
-- Prefixes are used, as before, so a suffix change (the trailing "— Тихе Місце" is added by
-- `pageHead()`) does not turn a working page into a false `broken`. `/clouds` is the index
-- route of `clouds.index.tsx`; the probe asks for the URL a child opens, without the
-- trailing slash, and production answers 200 for it.
--
-- Still no token and no page content stored: eight requests an hour instead of four, against
-- GitHub's unauthenticated limit for the one API call.

/**
 * Ask production, main and six real pages, once per hour.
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
  'Quarter-hourly pg_net probe of production /version.json, GitHub commits/main, and the home, world, story, games, clouds and resources pages. Returns the probe row id; no token, no page content stored.';
