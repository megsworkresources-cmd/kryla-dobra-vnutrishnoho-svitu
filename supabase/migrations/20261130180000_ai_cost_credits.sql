-- Cost-weighted AI spend ceiling.
--
-- The first limiter (20261128230000_ai_usage_limits.sql) counted calls, so a
-- three-word helper answer and a full four-scene story cost the same unit. That
-- makes the whole-app ceiling unable to answer "how much money may today spend?":
-- 300 voice clips and 300 stories were both "300 calls" and differ by roughly an
-- order of magnitude in price.
--
-- This migration keeps the same three limits (per-account burst, per-account
-- daily, whole-app daily) but moves them to credits: one credit is one US dollar
-- of model spend, and each call is charged its kind's price. `used` stays as a
-- plain call counter for telemetry; `cost` is what the limits are enforced on.
--
-- Charging still happens before the model is asked, so a failure keeps the charge
-- and the ceiling holds even when every request fails afterwards. Concurrency is
-- unchanged: the upsert takes the row lock, so two callers cannot both slip past
-- a limit.
--
-- The old call-counting RPC is dropped in the same transaction. Its deployed
-- callers fail closed ("limiter unavailable") for the few seconds before the new
-- app build is live, which the routes already render as the calm retry message.

begin;

alter table public.ai_usage_daily
  add column if not exists cost numeric(12, 4) not null default 0;

alter table public.ai_usage_burst
  add column if not exists cost numeric(12, 4) not null default 0;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.ai_usage_daily'::regclass
      and conname = 'ai_usage_daily_cost_check'
  ) then
    alter table public.ai_usage_daily
      add constraint ai_usage_daily_cost_check check (cost >= 0);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.ai_usage_burst'::regclass
      and conname = 'ai_usage_burst_cost_check'
  ) then
    alter table public.ai_usage_burst
      add constraint ai_usage_burst_cost_check check (cost >= 0);
  end if;
end
$$;

comment on column public.ai_usage_daily.cost is
  'Credits spent on this kind today. One credit is one US dollar of model spend; reserve_ai_credit enforces the limits on this column.';
comment on column public.ai_usage_burst.cost is
  'Credits spent on this kind in this five-minute window, so a burst limit is a spend limit too.';

comment on table public.ai_usage_daily is
  'Per-account AI call counts and credit spend per UTC day. Hidden from API roles; reserve_ai_credit is the only writer.';
comment on table public.ai_usage_burst is
  'Per-account AI call counts and credit spend per five-minute window. Hidden from API roles; reserve_ai_credit is the only writer.';

drop function if exists public.reserve_ai_call(text, integer, integer, integer);

-- ---------------------------------------------------------------------------
-- reserve_ai_credit: charge one call's credits against all three limits.
--
-- Returns one row: allowed, the reason when refused ('unauthorized', 'invalid',
-- 'burst', 'user_limit', 'global_limit'), and the credit counters after the
-- decision. The caller-supplied limits come from src/lib/ai-quota.server.ts, so
-- the ceiling can be lowered from the app without a schema change.
-- ---------------------------------------------------------------------------
create or replace function public.reserve_ai_credit(
  p_kind text,
  p_cost numeric,
  p_user_daily_limit numeric,
  p_burst_limit numeric,
  p_global_daily_limit numeric
)
returns table (allowed boolean, reason text, user_used numeric, global_used numeric)
language plpgsql
security definer
set search_path = public
as $$
DECLARE
  uid uuid := auth.uid();
  today date := (now() at time zone 'utc')::date;
  bucket timestamptz := to_timestamp(floor(extract(epoch from now()) / 300) * 300);
  v_daily numeric := 0;
  v_burst numeric := 0;
  v_global numeric := 0;
BEGIN
  IF uid IS NULL OR COALESCE((auth.jwt() ->> 'is_anonymous')::boolean, false) THEN
    RETURN QUERY SELECT false, 'unauthorized'::text, 0::numeric, 0::numeric;
    RETURN;
  END IF;

  -- A cost above one credit per call would be a caller bug, and a zero or
  -- negative cost would let a client spend for free, so refuse both.
  IF p_kind IS NULL OR p_kind NOT IN ('story', 'helper', 'voice')
     OR p_cost IS NULL OR p_cost <= 0 OR p_cost > 1
     OR p_user_daily_limit IS NULL OR p_user_daily_limit <= 0
     OR p_burst_limit IS NULL OR p_burst_limit <= 0
     OR p_global_daily_limit IS NULL OR p_global_daily_limit <= 0 THEN
    RETURN QUERY SELECT false, 'invalid'::text, 0::numeric, 0::numeric;
    RETURN;
  END IF;

  -- Housekeeping: both tables stay tiny because stale buckets and old days are
  -- dropped as calls arrive instead of waiting for a scheduled job.
  DELETE FROM public.ai_usage_burst WHERE window_start < now() - interval '1 hour';
  DELETE FROM public.ai_usage_daily WHERE day < today - 8;

  INSERT INTO public.ai_usage_burst(user_id, kind, window_start, used, cost)
  VALUES (uid, p_kind, bucket, 1, p_cost)
  ON CONFLICT (user_id, kind, window_start)
  DO UPDATE SET used = ai_usage_burst.used + 1, cost = ai_usage_burst.cost + EXCLUDED.cost
  RETURNING ai_usage_burst.cost INTO v_burst;

  IF v_burst > p_burst_limit THEN
    UPDATE public.ai_usage_burst SET used = used - 1, cost = cost - p_cost
      WHERE user_id = uid AND kind = p_kind AND window_start = bucket;
    RETURN QUERY SELECT false, 'burst'::text, 0::numeric, 0::numeric;
    RETURN;
  END IF;

  INSERT INTO public.ai_usage_daily(user_id, day, kind, used, cost)
  VALUES (uid, today, p_kind, 1, p_cost)
  ON CONFLICT (user_id, day, kind)
  DO UPDATE SET used = ai_usage_daily.used + 1, cost = ai_usage_daily.cost + EXCLUDED.cost
  RETURNING ai_usage_daily.cost INTO v_daily;

  IF v_daily > p_user_daily_limit THEN
    UPDATE public.ai_usage_daily SET used = used - 1, cost = cost - p_cost
      WHERE user_id = uid AND day = today AND kind = p_kind;
    UPDATE public.ai_usage_burst SET used = used - 1, cost = cost - p_cost
      WHERE user_id = uid AND kind = p_kind AND window_start = bucket;
    RETURN QUERY SELECT false, 'user_limit'::text, v_daily - p_cost, 0::numeric;
    RETURN;
  END IF;

  SELECT COALESCE(SUM(cost), 0)::numeric INTO v_global
    FROM public.ai_usage_daily WHERE day = today;

  IF v_global > p_global_daily_limit THEN
    UPDATE public.ai_usage_daily SET used = used - 1, cost = cost - p_cost
      WHERE user_id = uid AND day = today AND kind = p_kind;
    UPDATE public.ai_usage_burst SET used = used - 1, cost = cost - p_cost
      WHERE user_id = uid AND kind = p_kind AND window_start = bucket;
    RETURN QUERY SELECT false, 'global_limit'::text, v_daily - p_cost, v_global - p_cost;
    RETURN;
  END IF;

  RETURN QUERY SELECT true, NULL::text, v_daily, v_global;
END;
$$;

revoke all on function public.reserve_ai_credit(text, numeric, numeric, numeric, numeric) from public;
revoke all on function public.reserve_ai_credit(text, numeric, numeric, numeric, numeric) from anon;
grant execute on function public.reserve_ai_credit(text, numeric, numeric, numeric, numeric) to authenticated;

commit;
