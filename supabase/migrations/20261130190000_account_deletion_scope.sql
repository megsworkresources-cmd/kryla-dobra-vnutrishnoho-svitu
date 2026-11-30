-- Deleting an account must erase everything tied to it, not only the login: the
-- AI answers the adult reported and the usage counters that enforce the limits.
--
-- This is its own migration rather than an addition to 20261130180000, so a
-- project that already ran that file still receives the wider deletion.

begin;

create or replace function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path = ''
as $$
DECLARE
  uid uuid := auth.uid();
BEGIN
  IF uid IS NULL OR COALESCE((auth.jwt()->>'is_anonymous')::boolean, false) THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  DELETE FROM public.ai_reports WHERE user_id = uid;
  DELETE FROM public.ai_usage_daily WHERE user_id = uid;
  DELETE FROM public.ai_usage_burst WHERE user_id = uid;
  DELETE FROM public.shared_sunflowers WHERE owner_id = uid;
  DELETE FROM auth.users WHERE id = uid;
END;
$$;

revoke all on function public.delete_my_account() from public;
revoke all on function public.delete_my_account() from anon;
grant execute on function public.delete_my_account() to authenticated;

comment on function public.delete_my_account() is
  'Deletes the calling caregiver''s shared sunflower, AI reports, usage counters and auth account; no service-role key needed.';

commit;
