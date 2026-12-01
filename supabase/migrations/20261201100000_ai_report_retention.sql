-- Enforces the promise on /privacy (C3.6.7): a report is deleted no later than 90
-- days after the safety triage owner reviewed it. "Reviewed" is a human act in the
-- Supabase dashboard, so the row records when that happened, and the daily
-- **Report retention** workflow deletes rows whose review finished longer ago than
-- the window.
--
-- The delete is deliberately not callable by the app: `anon` and `authenticated`
-- have no EXECUTE, because a child-facing session must never be able to erase
-- evidence. The job connects as `postgres` (the same secret the schema drift check
-- uses) and the operator can run the same one line in the SQL editor:
--
--   select public.purge_reviewed_ai_reports(90);
--
-- Unreviewed rows are never touched: a report nobody has read is evidence, not
-- litter. The job fails loudly when such a row is older than the window, so the
-- backlog is handled by a person instead of disappearing in a purge.

begin;

alter table public.ai_reports
  add column if not exists reviewed_at timestamptz;

comment on column public.ai_reports.reviewed_at is
  'When the safety triage owner finished reviewing this row; null means still waiting. The retention job deletes reviewed rows 90 days after this moment.';

-- The retention job only looks at reviewed rows; the partial index keeps that scan
-- and the delete cheap without touching inserts.
create index if not exists ai_reports_reviewed_at_idx
  on public.ai_reports (reviewed_at)
  where reviewed_at is not null;

create or replace function public.purge_reviewed_ai_reports(p_retain_days integer)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
DECLARE
  removed integer;
BEGIN
  IF p_retain_days IS NULL OR p_retain_days NOT BETWEEN 1 AND 3650 THEN
    RAISE EXCEPTION 'retain days out of range';
  END IF;

  DELETE FROM public.ai_reports
  WHERE reviewed_at IS NOT NULL
    AND reviewed_at < now() - make_interval(days => p_retain_days);

  GET DIAGNOSTICS removed = ROW_COUNT;
  RETURN removed;
END;
$$;

revoke all on function public.purge_reviewed_ai_reports(integer) from public;
revoke all on function public.purge_reviewed_ai_reports(integer) from anon;
revoke all on function public.purge_reviewed_ai_reports(integer) from authenticated;

comment on function public.purge_reviewed_ai_reports(integer) is
  'Deletes ai_reports rows whose reviewed_at is older than p_retain_days; unreviewed rows are never touched. Not executable by anon or authenticated.';

commit;
