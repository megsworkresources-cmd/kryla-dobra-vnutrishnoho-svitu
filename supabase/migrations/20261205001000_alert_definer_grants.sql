-- Close the alert watcher and the canary to the browser.
--
-- `20261204150000` created `alert_alert_jobs()`, `alert_job_stalled()` and
-- `alert_webhook_canary()`, and revoked them from PUBLIC. On Supabase that is not the same
-- as revoking them from the roles a request runs as: the project grants every new function
-- and table to `anon` and `authenticated` explicitly, so the PUBLIC revoke left those grants
-- in place. An unauthenticated visitor could therefore call two security-definer functions
-- that read the webhook from Vault and post through pg_net, and the canaries table still
-- carried full table grants.
--
-- The schema contract already describes the intended state — no execute for `anon` or
-- `authenticated`, no grants on `deploy_alert_canaries` — so this is the missing half of the
-- earlier migration rather than a new decision. The pg_cron jobs and the probe call these
-- functions as the function owner, which is unaffected, and
-- `deploy_alert_pipeline_health` is a plain view read by its owner, so `check:deploy-alerts`
-- keeps reading it with the publishable key.

revoke all on function public.alert_alert_jobs() from public, anon, authenticated;
revoke all on function public.alert_webhook_canary() from public, anon, authenticated;
revoke all on function public.alert_job_stalled(text, interval) from public, anon, authenticated;
revoke all on table public.deploy_alert_canaries from public, anon, authenticated;
