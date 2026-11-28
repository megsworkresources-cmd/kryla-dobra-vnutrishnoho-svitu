-- Durable AI spend controls.
--
-- Every AI route (story, helper, voice) costs real money per call and must hold a
-- limit that survives a deploy, a cold start or a second worker. The first version
-- of this kept counters in a module-level Map, so each restart began with a clean
-- slate and a script could loop the story route for free.
--
-- Three limits, all enforced in one atomic function:
--   · per-account burst — a short window, so one client cannot spend a day's quota
--     in a second;
--   · per-account daily — how much one caregiver account may use per kind;
--   · a global daily ceiling across every account, which is the money stop.
--
-- A call is counted when it is allowed, before the model is asked, so a failure
-- does not hand the quota back: the ceiling must hold even if every request fails
-- after the charge. Callers treat "not allowed" as a normal, calm state.
--
-- The tables are deny-all for API roles: only this function reads or writes them.

begin;

create table if not exists public.ai_usage_daily (
  user_id uuid not null,
  day date not null,
  kind text not null,
  used integer not null default 0,
  primary key (user_id, day, kind)
);

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.ai_usage_daily'::regclass
      and conname = 'ai_usage_daily_kind_check'
  ) then
    alter table public.ai_usage_daily
      add constraint ai_usage_daily_kind_check check (kind in ('story', 'helper', 'voice'));
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.ai_usage_daily'::regclass
      and conname = 'ai_usage_daily_used_check'
  ) then
    alter table public.ai_usage_daily
      add constraint ai_usage_daily_used_check check (used >= 0);
  end if;
end
$$;

create index if not exists ai_usage_daily_day_idx on public.ai_usage_daily (day);

create table if not exists public.ai_usage_burst (
  user_id uuid not null,
  kind text not null,
  window_start timestamptz not null,
  used integer not null default 0,
  primary key (user_id, kind, window_start)
);

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.ai_usage_burst'::regclass
      and conname = 'ai_usage_burst_kind_check'
  ) then
    alter table public.ai_usage_burst
      add constraint ai_usage_burst_kind_check check (kind in ('story', 'helper', 'voice'));
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.ai_usage_burst'::regclass
      and conname = 'ai_usage_burst_used_check'
  ) then
    alter table public.ai_usage_burst
      add constraint ai_usage_burst_used_check check (used >= 0);
  end if;
end
$$;

create index if not exists ai_usage_burst_window_idx on public.ai_usage_burst (window_start);

revoke all on table public.ai_usage_daily from anon, authenticated;
revoke all on table public.ai_usage_burst from anon, authenticated;
grant all on table public.ai_usage_daily to service_role;
grant all on table public.ai_usage_burst to service_role;

alter table public.ai_usage_daily enable row level security;
alter table public.ai_usage_burst enable row level security;

comment on table public.ai_usage_daily is
  'Per-account AI call counts per UTC day. Hidden from API roles; reserve_ai_call is the only writer.';
comment on table public.ai_usage_burst is
  'Per-account AI call counts per five-minute window. Hidden from API roles; reserve_ai_call is the only writer.';

-- ---------------------------------------------------------------------------
-- reserve_ai_call: charge one call against all three limits, atomically.
--
-- Returns one row: allowed, the reason when refused ('unauthorized', 'invalid',
-- 'burst', 'user_limit', 'global_limit'), and the counters after the decision.
-- Counting first and deciding after makes concurrent callers serialise on the
-- row lock that the upsert takes, so two requests cannot both slip past a limit.
-- ---------------------------------------------------------------------------
create or replace function public.reserve_ai_call(
  p_kind text,
  p_user_daily_limit integer,
  p_burst_limit integer,
  p_global_daily_limit integer
)
returns table (allowed boolean, reason text, user_used integer, global_used integer)
language plpgsql
security definer
set search_path = public
as $$
DECLARE
  uid uuid := auth.uid();
  today date := (now() at time zone 'utc')::date;
  bucket timestamptz := to_timestamp(floor(extract(epoch from now()) / 300) * 300);
  v_daily integer := 0;
  v_burst integer := 0;
  v_global integer := 0;
BEGIN
  IF uid IS NULL OR COALESCE((auth.jwt() ->> 'is_anonymous')::boolean, false) THEN
    RETURN QUERY SELECT false, 'unauthorized'::text, 0, 0;
    RETURN;
  END IF;

  IF p_kind IS NULL OR p_kind NOT IN ('story', 'helper', 'voice')
     OR p_user_daily_limit IS NULL OR p_user_daily_limit < 1
     OR p_burst_limit IS NULL OR p_burst_limit < 1
     OR p_global_daily_limit IS NULL OR p_global_daily_limit < 1 THEN
    RETURN QUERY SELECT false, 'invalid'::text, 0, 0;
    RETURN;
  END IF;

  -- Housekeeping: both tables stay tiny because stale buckets and old days are
  -- dropped as calls arrive instead of waiting for a scheduled job.
  DELETE FROM public.ai_usage_burst WHERE window_start < now() - interval '1 hour';
  DELETE FROM public.ai_usage_daily WHERE day < today - 8;

  INSERT INTO public.ai_usage_burst(user_id, kind, window_start, used)
  VALUES (uid, p_kind, bucket, 1)
  ON CONFLICT (user_id, kind, window_start)
  DO UPDATE SET used = ai_usage_burst.used + 1
  RETURNING used INTO v_burst;

  IF v_burst > p_burst_limit THEN
    UPDATE public.ai_usage_burst SET used = used - 1
      WHERE user_id = uid AND kind = p_kind AND window_start = bucket;
    RETURN QUERY SELECT false, 'burst'::text, 0, 0;
    RETURN;
  END IF;

  INSERT INTO public.ai_usage_daily(user_id, day, kind, used)
  VALUES (uid, today, p_kind, 1)
  ON CONFLICT (user_id, day, kind)
  DO UPDATE SET used = ai_usage_daily.used + 1
  RETURNING used INTO v_daily;

  IF v_daily > p_user_daily_limit THEN
    UPDATE public.ai_usage_daily SET used = used - 1
      WHERE user_id = uid AND day = today AND kind = p_kind;
    UPDATE public.ai_usage_burst SET used = used - 1
      WHERE user_id = uid AND kind = p_kind AND window_start = bucket;
    RETURN QUERY SELECT false, 'user_limit'::text, v_daily - 1, 0;
    RETURN;
  END IF;

  SELECT COALESCE(SUM(used), 0)::integer INTO v_global
    FROM public.ai_usage_daily WHERE day = today;

  IF v_global > p_global_daily_limit THEN
    UPDATE public.ai_usage_daily SET used = used - 1
      WHERE user_id = uid AND day = today AND kind = p_kind;
    UPDATE public.ai_usage_burst SET used = used - 1
      WHERE user_id = uid AND kind = p_kind AND window_start = bucket;
    RETURN QUERY SELECT false, 'global_limit'::text, v_daily - 1, v_global - 1;
    RETURN;
  END IF;

  RETURN QUERY SELECT true, NULL::text, v_daily, v_global;
END;
$$;

revoke all on function public.reserve_ai_call(text, integer, integer, integer) from public;
revoke all on function public.reserve_ai_call(text, integer, integer, integer) from anon;
grant execute on function public.reserve_ai_call(text, integer, integer, integer) to authenticated;

commit;
