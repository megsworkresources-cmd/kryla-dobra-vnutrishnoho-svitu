-- A quarter-hour probe is worth its cost; a three-hour silence on `unknown` is not.
--
-- The hourly probe (`20261203042000`) fires at :47, `deploy-health-probe-settle` closes it
-- 3 minutes later (every settled row through 2026-12-03 measured exactly 180 s of lag), and
-- `deploy-health-alert` (`20261203070000`) posts the verdict at the next :03–:58/5 slot.
-- So a verdict that *has* been probed reaches the phone in about 6 minutes — but a failure
-- that begins just after a probe waits for the next one, which makes the real detection
-- time anywhere from 6 to 66 minutes, 39 minutes on average.
--
-- What the extra probes cost, measured rather than guessed: each probe is four public GETs
-- (`/version.json`, GitHub's `commits/main`, `/`, `/world`), so 24 an hour becomes 96 — 384
-- requests a day instead of 96, of which half are SSR page renders (192 a day). GitHub's
-- unauthenticated limit is 60 an hour and this still uses one request per probe, so 4 an
-- hour. It writes one row per probe: 2,880 rows over the 30-day retention, well under a
-- megabyte in a 12 MB database, and `net._http_response` still holds at most the four
-- rows of an in-flight probe. The two jobs that actually wake every five minutes — settle
-- and alert, 288 runs a day each — are unchanged in cadence; they just find a row more
-- often. No new cron entries, no new secrets, no new pages.
--
-- In exchange the window shrinks to 15 minutes of waiting at worst plus the same 6 minutes
-- to deliver: 21 minutes worst case, about 13 on average, against 66 and 39.
--
-- `unknown` is the one verdict that is about this check rather than about production: it
-- means GitHub's public API answered something other than a commit (usually an
-- unauthenticated rate limit on a shared egress IP), so production may be perfectly fine.
-- It used to need three consecutive hourly probes — three hours of silence before anyone
-- heard that production had stopped being verified. At four probes an hour, two consecutive
-- answers are 30 minutes: still two independent failed reads of GitHub, five times faster
-- than before, and the 6-hour per-kind cooldown still caps a continuing incident at four
-- messages a day. The definite verdicts — `unreachable` (production served no commit) and
-- `broken` (a page stopped rendering) — keep alerting on the first probe: those are about
-- production, and waiting a second probe for them would only delay a real outage.

/**
 * The alert the newest probe warrants, now with two consecutive unknown answers.
 *
 * Unchanged otherwise: `pending` says the probe has not settled, a merge younger than 45
 * minutes is still building, and anything good is quiet.
 */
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
  if p.id is null or p.fired_at < now() - interval '2 hours' then
    return array[
      'stale_probe',
      case
        when p.id is null then 'the production probe has never run'
        else 'the last probe was '
          || round(extract(epoch from now() - p.fired_at) / 3600) || ' h ago'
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
  'The alert a bad probe verdict warrants: stale_probe, unreachable, broken, behind, unknown after two consecutive probes, pending, or nothing. Reads only the probe row; no token, no content.';

revoke all on function public.deploy_health_alert_kind() from public;
revoke all on function public.deploy_health_alert_kind() from anon;
revoke all on function public.deploy_health_alert_kind() from authenticated;

-- Every fifteen minutes, keeping :47 so the existing :50 settle and :53 delivery still line
-- up, and adding :02, :17 and :32 — each settled by the :05, :20 and :35 pass. Clear of the
-- report watch (:07), its workflow (:23), the retention purge (:13) and this workflow's own
-- 06:17 schedule.
do $cron$
begin
  if exists (select 1 from cron.job where jobname = 'deploy-health-probe') then
    perform cron.unschedule('deploy-health-probe');
  end if;
  perform cron.schedule(
    'deploy-health-probe',
    '2,17,32,47 * * * *',
    $job$select public.fire_deploy_health_probe()$job$
  );
end
$cron$;

comment on table public.deploy_health_probes is
  'One row per quarter-hourly production probe: the commit /version.json named, main''s head from GitHub''s public API, whether they matched, and the two pages it rendered. Two public commit shas, HTTP statuses and page markers; no page content, no account data, no token.';
