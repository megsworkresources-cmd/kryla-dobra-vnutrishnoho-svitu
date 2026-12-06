/**
 * Local validation for supabase/migrations/20261206120000_deploy_health_worker_precache.sql.
 *
 * Runs the migration against PGlite — PostgreSQL compiled to WASM, in-process, no server or
 * credentials — with the Supabase pieces it touches stubbed: `net.http_get` records each GET
 * and returns its id, `net._http_response` stands in for pg_net's worker answers,
 * `cron.schedule`/`cron.unschedule` and `vault.secrets`/`vault.decrypted_secrets` exist but are
 * unused by these functions, and `deploy_site_url()`/`alert_alert_jobs()` are minimal stand-ins.
 *
 * It then drives one probe through fire → answer → settle and asserts the `/sw.js` entries:
 * one download for both markers, in_sync only when both files are precached, broken with the
 * worker wording when either is missing, `fallbackURL:"/offline.html"` not counting as a
 * precache, and a non-200 or lost answer settling as such. This proves the function bodies run
 * and the verdicts are the intended ones; it does not exercise real pg_net, pg_cron or Vault.
 *
 *   bun run db:check-worker-precache
 *   node scripts/check-worker-precache-migration.mjs [path/to/migration.sql]
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const MIGRATION =
  process.argv[2] ??
  new URL(
    "../supabase/migrations/20261206120000_deploy_health_worker_precache.sql",
    import.meta.url,
  );

const HARNESS = `
create schema net;
create table net._http_response (
  id bigint primary key,
  status_code integer,
  content text
);
create table net.stub_requests (
  id bigint generated always as identity primary key,
  url text not null,
  headers jsonb,
  timeout_ms integer
);
create function net.http_get(
  url text,
  headers jsonb default '{}'::jsonb,
  timeout_milliseconds integer default 5000
) returns bigint language sql as $$
  insert into net.stub_requests (url, headers, timeout_ms)
  values (url, headers, timeout_milliseconds)
  returning id
$$;

create schema cron;
create function cron.schedule(job_name text, schedule text, command text) returns bigint
language sql as $$ select 1::bigint $$;
create function cron.unschedule(job_name text) returns boolean
language sql as $$ select true $$;

create schema vault;
create table vault.secrets (id uuid default gen_random_uuid(), name text unique, secret text);
create view vault.decrypted_secrets as
  select id, name, secret as decrypted_secret from vault.secrets;

create table public.deploy_health_probes (
  id bigint generated always as identity primary key,
  fired_at timestamptz not null default now(),
  production_request_id bigint,
  main_request_id bigint,
  settled_at timestamptz,
  status text not null check (
    status in ('pending', 'in_sync', 'behind', 'unreachable', 'unknown', 'broken')
  ),
  production_http integer,
  github_http integer,
  deployed_commit text,
  main_commit text,
  main_committed_at timestamptz,
  detail text,
  route_paths text[],
  route_markers text[],
  route_request_ids bigint[],
  route_http integer[]
);

create function public.deploy_site_url() returns text
language sql immutable as $$ select 'https://prod.example.test'::text $$;
create function public.alert_alert_jobs() returns void
language plpgsql as $$ begin end $$;

insert into vault.secrets (name, secret) values ('deploy_alert_webhook_url', 'stub');
`;

const HEAD = "abcdef1234567890abcdef1234567890abcdef12";
const PAGE_MARKERS = [
  "<title>Тихе Місце",
  "<title>Мапа світу",
  "<title>Казка для мене",
  "<title>Ігри",
  "<title>Королівство хмар",
  "<title>Ресурси для батьків",
];
const HEALTHY_WORKER =
  'self.workbox.precaching.precacheAndRoute([{revision:"1",url:"offline.html"},' +
  '{revision:"2",url:"manifest.webmanifest"}]);self.skipWaiting();self.clientsClaim();';

const db = new PGlite();
const pass = (message) => console.log(`PASS ${message}`);

async function reset() {
  await db.exec(`
    truncate public.deploy_health_probes restart identity;
    truncate net._http_response;
    truncate net.stub_requests restart identity;
  `);
}

async function fire() {
  const { rows } = await db.query("select public.fire_deploy_health_probe() as id");
  return rows[0].id;
}

async function requests() {
  const { rows } = await db.query(
    "select id, url, headers, timeout_ms from net.stub_requests order by id",
  );
  return rows;
}

async function answer(id, status, body) {
  await db.query("insert into net._http_response (id, status_code, content) values ($1,$2,$3)", [
    id,
    status,
    body,
  ]);
}

async function age(id, interval = "1 minute") {
  await db.query(
    `update public.deploy_health_probes set fired_at = now() - interval '${interval}' where id = $1`,
    [id],
  );
}

async function settle() {
  const { rows } = await db.query("select public.settle_deploy_health_probes() as settled");
  return rows[0].settled;
}

async function probe(id) {
  const { rows } = await db.query("select * from public.deploy_health_probes where id = $1", [id]);
  return rows[0];
}

/** Answer every request of a fired probe: production, GitHub, six pages, then /sw.js. */
async function answerAll({ swBody, homeBody } = {}) {
  const reqs = await requests();
  assert.equal(reqs.length, 9, "one request each for version, GitHub, six pages and /sw.js");
  await answer(reqs[0].id, 200, JSON.stringify({ commit: HEAD }));
  await answer(
    reqs[1].id,
    200,
    JSON.stringify({ sha: HEAD, commit: { committer: { date: "2026-12-06T20:00:00Z" } } }),
  );
  for (let i = 0; i < 6; i++) {
    const body = i === 0 && homeBody ? homeBody : `${PAGE_MARKERS[i]} ...`;
    await answer(reqs[2 + i].id, 200, body);
  }
  await answer(reqs[8].id, 200, swBody);
  return reqs;
}

try {
  await db.exec(HARNESS);
  pass("harness: net, cron and vault stubs plus the deploy_health_probes schema");

  await db.exec(readFileSync(MIGRATION, "utf8"));
  pass("migration applied: both function bodies compile");

  await reset();
  const fired = await probe(await fire());
  const reqs = await requests();
  assert.deepEqual(fired.route_paths, [
    "/",
    "/world",
    "/story",
    "/games",
    "/clouds",
    "/resources",
    "/sw.js",
    "/sw.js",
  ]);
  assert.deepEqual(fired.route_markers.slice(6), ['"offline.html"', '"manifest.webmanifest"']);
  assert.equal(fired.route_request_ids.length, 8);
  assert.equal(fired.route_request_ids[6], fired.route_request_ids[7], "both markers use one GET");
  assert.equal(reqs.length, 9, "one version, one GitHub, six pages, one /sw.js");
  const swRequests = reqs.filter((request) =>
    request.url.startsWith("https://prod.example.test/sw.js"),
  );
  assert.equal(swRequests.length, 1, "exactly one /sw.js download");
  assert.match(
    swRequests[0].url,
    /\/sw\.js\?deploy-check=\d{10,}$/,
    "cache-busted like version.json",
  );
  assert.equal(swRequests[0].timeout_ms, 10000);
  assert.equal(swRequests[0].headers["Accept-Encoding"], "identity");
  assert.deepEqual(
    fired.route_request_ids.slice(0, 6),
    reqs.slice(2, 8).map((request) => request.id),
  );
  pass("fire: /sw.js fetched once, two quoted markers settle on that one response");

  await reset();
  const waiting = await fire();
  const partial = await requests();
  await answer(partial[0].id, 200, JSON.stringify({ commit: HEAD }));
  await answer(partial[1].id, 200, JSON.stringify({ sha: HEAD }));
  assert.equal(await settle(), 0, "missing page/worker answers do not settle");
  assert.equal((await probe(waiting)).settled_at, null);
  assert.equal((await probe(waiting)).status, "pending");
  pass("settle: waits while the worker response has not arrived");

  await reset();
  const healthy = await fire();
  await answerAll({ swBody: HEALTHY_WORKER });
  await age(healthy);
  assert.equal(await settle(), 1);
  const settled = await probe(healthy);
  assert.equal(settled.status, "in_sync");
  assert.equal(settled.detail, null);
  assert.deepEqual(settled.route_http, Array(8).fill(200));
  assert.equal(settled.production_http, 200);
  assert.equal(settled.github_http, 200);
  assert.equal(settled.deployed_commit, HEAD);
  assert.equal((await db.query("select count(*)::int as n from net._http_response")).rows[0].n, 0);
  pass("settle: precaching worker settles in_sync with eight 200 route codes");

  await reset();
  const noOffline = await fire();
  await answerAll({
    swBody: 'precacheAndRoute([{url:"manifest.webmanifest"}]);skipWaiting();clientsClaim();',
  });
  await age(noOffline);
  assert.equal(await settle(), 1);
  const brokenOffline = await probe(noOffline);
  assert.equal(brokenOffline.status, "broken");
  assert.equal(brokenOffline.detail, 'production /sw.js does not precache "offline.html"');
  assert.deepEqual(brokenOffline.route_http, Array(8).fill(200));
  pass("settle: missing offline.html is broken with the worker-specific detail");

  await reset();
  const noManifest = await fire();
  await answerAll({ swBody: 'precacheAndRoute([{url:"offline.html"}]);' });
  await age(noManifest);
  assert.equal(await settle(), 1);
  const brokenManifest = await probe(noManifest);
  assert.equal(brokenManifest.status, "broken");
  assert.equal(brokenManifest.detail, 'production /sw.js does not precache "manifest.webmanifest"');
  pass("settle: missing manifest.webmanifest is broken with the second marker named");

  await reset();
  const fallbackOnly = await fire();
  await answerAll({
    swBody:
      'precacheAndRoute([{url:"manifest.webmanifest"}]);' +
      'const fallbackURL="/offline.html";skipWaiting();clientsClaim();',
  });
  await age(fallbackOnly);
  assert.equal(await settle(), 1);
  const brokenFallback = await probe(fallbackOnly);
  assert.equal(brokenFallback.status, "broken");
  assert.equal(brokenFallback.detail, 'production /sw.js does not precache "offline.html"');
  pass('settle: fallbackURL:"/offline.html" alone cannot pass as a precached entry');

  await reset();
  const badPage = await fire();
  await answerAll({ swBody: HEALTHY_WORKER, homeBody: "<title>Something else</title>" });
  await age(badPage);
  assert.equal(await settle(), 1);
  const brokenPage = await probe(badPage);
  assert.equal(brokenPage.status, "broken");
  assert.equal(brokenPage.detail, "production / rendered without its marker");
  pass("settle: page failures still say the page rendered without its marker");

  await reset();
  const notFound = await fire();
  const answered = await answerAll({ swBody: HEALTHY_WORKER });
  await db.query("update net._http_response set status_code = 404, content = '' where id = $1", [
    answered[8].id,
  ]);
  await age(notFound);
  assert.equal(await settle(), 1);
  const brokenStatus = await probe(notFound);
  assert.equal(brokenStatus.status, "broken");
  assert.equal(
    brokenStatus.detail,
    "production /sw.js answered 404",
    "named once, not once per marker",
  );
  assert.equal(brokenStatus.route_http[7], 404);
  pass("settle: a non-200 /sw.js settles broken before any marker check");

  await reset();
  const lost = await fire();
  const unanswered = await requests();
  await answer(unanswered[0].id, 200, JSON.stringify({ commit: HEAD }));
  await answer(unanswered[1].id, 200, JSON.stringify({ sha: HEAD }));
  for (const [index, request] of unanswered.slice(2, 8).entries())
    await answer(request.id, 200, `${PAGE_MARKERS[index]} ...`);
  await age(lost, "5 minutes");
  assert.equal(await settle(), 1, "past the two-minute window a missing worker answer settles");
  const brokenLost = await probe(lost);
  assert.equal(brokenLost.status, "broken");
  assert.equal(brokenLost.detail, "production /sw.js answered nothing", "named once");
  assert.equal(
    (
      await db.query(
        "select route_http[8] is null as is_null from public.deploy_health_probes where id = $1",
        [lost],
      )
    ).rows[0].is_null,
    true,
    "the lost /sw.js code stays SQL NULL",
  );
  pass("settle: a lost /sw.js answer settles broken as 'answered nothing'");

  console.log("\nAll checks passed against PGlite (PostgreSQL in WASM).");
} finally {
  await db.close();
}
