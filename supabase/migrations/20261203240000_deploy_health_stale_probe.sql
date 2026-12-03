-- With a probe every fifteen minutes, two hours of silence is eight missed probes.
--
-- `stale_probe` is the dead-man's switch for the probe itself: it is the only verdict that
-- can still be delivered when the pg_cron job has stopped, which is why `deploy-health-alert`
-- runs on its own schedule. At the hourly cadence it originally shipped with, a two-hour
-- threshold bought tolerance for a slow pass — one probe could fail to settle and the next
-- would still arrive inside the window. At `2,17,32,47 * * * *` (`20261203220000`) that
-- tolerance is far too wide: the alert waited eight intervals before saying that production
-- had stopped being verified at all, and the phone learned about a dead probe two hours later.
--
-- Forty-five minutes is three missed slots and nine settle passes. One probe that did not
-- answer is absorbed (`deploy-health-probe-settle` settles a request within ~180 s, and a
-- probe that never answers is closed after two minutes), so the window rules out a single
-- slow or dropped request while still reporting a stopped job within the hour the check was
-- designed for. It is also the same 45 minutes the `behind` verdict already uses as the
-- build grace, so "the probe is late" and "the deploy is late" now read the same.
--
-- The message reports minutes rather than hours for the same reason: at this threshold the
-- old `round(... / 3600) || ' h ago'` would almost always have said "0 h ago", which tells
-- the person holding the phone nothing.
--
-- Everything else in the verdict is unchanged: `pending` while a probe is in flight, a merge
-- younger than the grace still building, `unreachable`, `broken` and two consecutive
-- `unknown` answers all behave exactly as `20261203220000` left them.

create or replace function public.deploy_health_alert_kind()
returns text[]
language plpgsql
security definer
set search_path = public
as $$
declare
  p record;
  unknown_run integer;
begin
  select * into p
  from public.deploy_health_probes
  order by fired_at desc
  limit 1;

  -- The probe job stopping is the one failure the probe cannot report on itself.
  if p.id is null or p.fired_at < now() - interval '45 minutes' then
    return array[
      'stale_probe',
      case
        when p.id is null then 'the production probe has never run'
        else 'the last probe was '
          || round(extract(epoch from now() - p.fired_at) / 60) || ' min ago'
      end
    ];
  end if;

  if p.settled_at is null then
    return array['pending', null::text];
  end if;

  if p.status = 'unreachable' then
    return array[
      'unreachable',
      coalesce(p.detail, 'production served no commit from /version.json')
    ];
  end if;

  if p.status = 'broken' then
    return array[
      'broken',
      coalesce(p.detail, 'a page on production did not render')
    ];
  end if;

  if p.status = 'behind'
     and (
       p.main_committed_at is null
       or p.main_committed_at < now() - interval '45 minutes'
     ) then
    return array[
      'behind',
      coalesce(
        p.detail,
        'production serves ' || left(coalesce(p.deployed_commit, 'an unknown commit'), 7)
      )
    ];
  end if;

  if p.status = 'unknown' then
    -- Two consecutive probes, not three: at this cadence that is 30 minutes, and one
    -- unreadable GitHub answer is the thing this filter exists to absorb.
    select count(*) into unknown_run
    from (
      select status
      from public.deploy_health_probes
      where settled_at is not null
      order by fired_at desc
      limit 2
    ) recent
    where recent.status = 'unknown';

    if unknown_run >= 2 then
      return array['unknown', coalesce(p.detail, 'GitHub main could not be read')];
    end if;
  end if;

  return array[null::text, null::text];
end;
$$;

comment on function public.deploy_health_alert_kind() is
  'The alert a bad probe verdict warrants: stale_probe after 45 minutes (three missed quarter-hourly probes), unreachable, broken, behind, unknown after two consecutive probes, pending, or nothing. Reads only the probe row; no token, no content.';

revoke all on function public.deploy_health_alert_kind() from public;
revoke all on function public.deploy_health_alert_kind() from anon;
revoke all on function public.deploy_health_alert_kind() from authenticated;
