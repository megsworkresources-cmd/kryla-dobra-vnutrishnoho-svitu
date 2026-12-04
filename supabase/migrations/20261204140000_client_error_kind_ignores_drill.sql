-- A drill's counter sits in the same table a real one does, and the rate rule read it.
--
-- `client_error_alert_kind()` sums `client_error_events` with no route filter, so a
-- counter an interrupted drill left on `/__drill` could clear the jump rule and make
-- `alert_client_errors()` post a real, unmarked message — the check from
-- `20261204130000` made that visible, not impossible. The drill's own leg, on the other
-- hand, has to see its own counter: it is the thing that proves the path.
--
-- So the drill marks its transaction instead of its rows being trusted. `deploy-alert-drill`
-- runs the synthetic counter and the call that reads it inside one `sql.begin`, and sets
-- `tykhe.drill = 'on'` there with `set_config(..., true)` — a transaction-local setting
-- that cannot outlive that transaction, so the cron job can never inherit it. Without it,
-- `/__drill` rows are left out of the window, the baseline and the breakdown, and one can
-- no longer page anyone; it only shows up in the leftover check.
--
-- The message shape is unchanged: the drill's transaction still sees its route, so
-- `alert_client_errors()` keeps marking that message with `[drill] `.

create or replace function public.client_error_alert_kind()
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  window_start timestamptz := date_trunc('minute', now()) - interval '15 minutes';
  baseline_start timestamptz := date_trunc('minute', now()) - interval '75 minutes';
  drill boolean := coalesce(current_setting('tykhe.drill', true), '') = 'on';
  recent integer;
  baseline numeric;
  kind_detail text;
  route_detail text;
begin
  select coalesce(sum(reports), 0) into recent
  from public.client_error_events
  where bucket >= window_start
    and (drill or route <> '/__drill');

  -- The hour before the window, expressed as one fifteen-minute slice.
  select coalesce(sum(reports), 0) / 4.0 into baseline
  from public.client_error_events
  where bucket >= baseline_start
    and bucket < window_start
    and (drill or route <> '/__drill');

  if recent < 10 or recent < 3 * baseline then
    return null;
  end if;

  select string_agg(kind || ' ' || total, ', ' order by total desc) into kind_detail
  from (
    select kind, sum(reports)::integer as total
    from public.client_error_events
    where bucket >= window_start
      and (drill or route <> '/__drill')
    group by kind
  ) kinds;

  select string_agg(route || ' ' || total, ', ' order by total desc) into route_detail
  from (
    select route, sum(reports)::integer as total
    from public.client_error_events
    where bucket >= window_start
      and (drill or route <> '/__drill')
    group by route
    order by sum(reports) desc
    limit 2
  ) routes;

  return recent || ' reports in 15 min (baseline ' || round(baseline) || '): '
    || coalesce(kind_detail, 'unknown kind')
    || coalesce(' on ' || route_detail, '');
end;
$$;

comment on function public.client_error_alert_kind() is
  'The message a jump in the client-error rate warrants — at least ten reports in fifteen minutes and three times the hour before — or null when the rate is ordinary. A drill counter on /__drill is left out unless the caller set tykhe.drill for its own transaction. Reads aggregates only.';
