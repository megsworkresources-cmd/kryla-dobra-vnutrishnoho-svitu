-- Makes a new safety report impossible to miss (C3.2/C3.3 follow-up). The app writes a
-- report, and until now nothing told anyone: the triage chair started with a person
-- remembering to open the table, and the 90-day clock only starts when a report is
-- marked reviewed — so an unseen report is kept indefinitely while `/privacy` implies it
-- is not.
--
-- The queue is deliberately aggregate-only: one row with a count and the age of the
-- oldest waiting report. No content, no author, no row identity, so it is safe to expose
-- with the publishable key the app already ships, exactly like
-- `public.report_retention_health`.
--
-- `scripts/report-watch.mjs` reads it hourly through PostgREST, with no database password,
-- and `.github/workflows/report-watch.yml` files or updates a GitHub issue when the count
-- is above zero. A waiting report that is more than a day old also fails the run, so the
-- reminder escalates instead of quietly scrolling past.

begin;

create or replace view public.report_queue_health as
select
  count(*) FILTER (WHERE reviewed_at IS NULL)::integer as unreviewed,
  coalesce(
    floor(
      extract(epoch FROM now() - min(created_at) FILTER (WHERE reviewed_at IS NULL)) / 86400
    )::integer,
    0
  ) as oldest_unreviewed_days
from public.ai_reports;

comment on view public.report_queue_health is
  'How many AI safety reports are waiting for review and how old the oldest is. Aggregate only: no report content, no author, no row identity.';

-- The view runs as its owner, so it can count rows under RLS without granting anyone
-- access to the table itself.
grant select on public.report_queue_health to anon;
grant select on public.report_queue_health to authenticated;

commit;
