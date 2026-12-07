-- The probe now renders six pages; its table comment still said two.
comment on table public.deploy_health_probes is
  'One row per quarter-hourly production probe: the commit /version.json named, main''s head from GitHub''s public API, whether they matched, and the six pages it rendered. Two public commit shas, HTTP statuses and page markers; no page content, no account data, no token.';
