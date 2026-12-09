-- `20261201100000` gave `reviewed_at` a comment that said the purge deletes reviewed
-- rows "90 days after this moment". `/privacy` promises deletion "about 90 days" after
-- review (C3.6.7), because the purge is a daily pg_cron job and can land just after the
-- window. Editing that file corrected the text a rebuild would use, but Supabase records
-- a migration by version and never runs it again, so the live catalogue kept the old
-- wording. This file re-runs the one statement. Comments only: no column, function,
-- grant or schedule change, so the schema contract and the drift check stay as they are.

comment on column public.ai_reports.reviewed_at is
  'When the safety triage owner finished reviewing this row; null means still waiting. The retention job deletes reviewed rows about 90 days after this moment.';
