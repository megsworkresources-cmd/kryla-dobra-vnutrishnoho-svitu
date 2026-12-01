-- Keeps the promise on /privacy (C3.6.7) without a secret: pg_cron runs the same
-- definer function every day at 04:13 UTC, from inside the database. Before this, the
-- only trigger was the **Report retention** workflow, which needs the repository
-- secret SUPABASE_DB_PASSWORD; when that secret was missing or stored in the wrong
-- place, the deletion silently had no runner and /privacy promised more than the
-- system did.
--
-- The workflow stays, for the part no job can do: it reports a report that has waited
-- for review longer than the window. Unreviewed rows are evidence and are never
-- purged, so that backlog is a person's task (C3.4).
--
-- The job runs as `postgres` and calls the function the app cannot execute: `anon` and
-- authenticated still have no EXECUTE on it.
--
-- Applied 2026-12-01 and verified with a real scheduled execution rather than a row in
-- cron.job: scheduled every minute, the job ran at 04:10:00 UTC (status `succeeded`,
-- return_message `1 row`), deleted the row reviewed 100 days earlier, and left both the
-- row reviewed 10 days earlier and the never-reviewed row untouched. It was then put
-- back on the daily schedule. `cron.schedule` updates a job of the same name, so
-- re-running this migration is safe.

begin;

create extension if not exists pg_cron;

select cron.schedule(
  'purge-reviewed-ai-reports',
  '13 4 * * *',
  'select public.purge_reviewed_ai_reports(90)'
);

commit;
