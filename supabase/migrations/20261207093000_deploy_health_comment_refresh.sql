-- The probe has recorded routes since `20261203090000`, gained `/sw.js` precache markers in
-- `20261206120000`, fetched the offline page and manifest themselves in `20261207090000`, and
-- has run every quarter-hour since `20261203220000`. Its table, column and view comments still
-- described the hourly, two-page probe, and three of the four route columns had no comment at
-- all. Comments only: no function body, grant or column changes, so the schema contract and the
-- drift check stay as they are.

comment on table public.deploy_health_probes is
  'One row per quarter-hourly production probe: the commit /version.json named, main''s head from GitHub''s public API, whether they matched, and ten route entries — the six pages, /offline.html, /manifest.webmanifest and /sw.js twice for its two precache markers. Public commit shas, HTTP statuses and markers only; no page content, no account data, no token.';

comment on column public.deploy_health_probes.route_paths is
  'The URLs this probe fetched, in request order (the six pages, /offline.html, /manifest.webmanifest, then /sw.js twice for its two markers), with route_markers, route_http and route_request_ids aligned by position; empty on probes from before route checks.';

comment on column public.deploy_health_probes.route_markers is
  'The text each answer had to contain, aligned by position with route_paths: a page''s headline, the offline page''s <title>, the manifest''s short_name, or a precache entry in /sw.js; null where the request was lost.';

comment on column public.deploy_health_probes.route_http is
  'The HTTP status of each answer, aligned by position with route_paths; null when pg_net recorded no answer.';

comment on column public.deploy_health_probes.route_request_ids is
  'The pg_net request id behind each answer, aligned by position with route_paths; the two /sw.js markers share one id because a single GET carries both.';

comment on table public.deploy_health_alerts is
  'One row per alert a bad production-probe verdict tried to send: the verdict, whether the webhook accepted it, and the pg_net request id. No token, no content, no account data.';

comment on view public.deploy_health_probe_health is
  'Last settled quarter-hourly production probe, the day''s counts, and whether an alert webhook can deliver a bad verdict. No content, no account data, no token, and never the webhook URL itself.';
