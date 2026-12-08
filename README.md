# Тихе Місце (Tykhe Mistse)

A free Ukrainian-language storybook world for children aged 5–13: feelings, breathing, stories, drawing and a caregiver-tended sunflower garden.

This project was built with [Lovable](https://lovable.dev).

## Production

Production is deployed on Vercel: **https://kryla-dobra-vnutrishnoho-svitu.vercel.app**

Vercel builds from the repository using `vercel.json`; pushing to `main` deploys the app. The Lovable editor is optional and its sync is independent of the live Vercel site.

Check the live page, the offline page and manifest, and all 19 recorded films after a deploy:

```sh
bun run verify:deploy
```

The check reads `/version.json` and fails unless it names the commit it is checking — `--expect <sha>`, or the local `HEAD` by default — so a deployment that is stale or serving a different build turns the run red instead of being skipped; `--skip-commit` opts out for a local preview that serves no such file. Caregiver sign-in redirects use the current origin, so add **https://kryla-dobra-vnutrishnoho-svitu.vercel.app** to Supabase Auth → URL Configuration (Site URL and Redirect URLs).

The production check also probes Supabase Auth with an expired token: it confirms the Site URL fallback, the `/caregiver-login` and `/reset-password` callbacks, and that a foreign origin is rejected. It creates no account and sends no email. Pass `--skip-auth` to bypass it; a custom `--base` skips it automatically.

The same check runs in GitHub Actions on every push to `main`, daily at 06:17 UTC, and on demand from the Actions tab with **Run workflow** (`.github/workflows/deploy-health.yml`). If it fails, the workflow opens or updates a GitHub issue assigned to the repository owner, so GitHub’s usual issue notifications apply; close the issue once the check is green.

### Drilling the alert webhook

After changing the alert webhook in Vault (`deploy_alert_webhook_url`), prove it still delivers:

```sh
bun run drill:deploy-alert
```

It also proves the ingestion half of the client-error path: it posts one real report to `/client-errors` on the deployed site, exactly as the page does, and requires the counter in `client_error_events` to appear — the route answers `204` even when the write failed, so the status alone would prove nothing — then deletes that counter with the rest. It drills both paths that post to the same Vault secret, because a webhook that accepts one message shape can still reject the other: it inserts one synthetic `behind` probe and calls the real `alert_deploy_health()` (the `deploy-health-alert` cron's function), then inserts one synthetic client-error counter that clears `client_error_alert_kind()`'s jump rule and calls the real `alert_client_errors()` (the `client-error-alert` cron's function). It fails unless the webhook accepts each message (2xx: 200 on Slack, ntfy and Google Chat, 204 on Discord), and both messages start with `[drill] `, so a drill can never be read as an incident; then it removes both alerts, the probe, the synthetic counter and the pg_net responses in a single statement, so neither cron job can report the drill or a recovery it caused. Each leg refuses only itself inside the six-hour cooldown of a real alert on its own path (half an hour after a failed send), where the message would be suppressed anyway; the other leg still runs. Interrupting it is safe: Ctrl-C or `kill` stops the wait at once, deletes the same rows and only then exits with 130 or 143, so a half-run drill can never leave a synthetic `behind` probe for the alert job; a `SIGKILL` that skips that is swept up by the next run, which removes any `drill:` row before it reads the alert history. The alert functions are revoked from the API roles, so the drill needs a database connection: `SUPABASE_DB_URL`, or `SUPABASE_DB_PASSWORD` to assemble the pooler URI as `bun run db:drift` does.

### Watching the alert jobs

`check:deploy-probe` reads the verdict, but a job that stops posting leaves that verdict intact and its last `sent` row looking healthy — which is the one failure the alerting path could not report on itself. `bun run check:deploy-alerts` closes it: it reads `public.deploy_alert_pipeline_health` (migration `20261204110000`) and goes red when `deploy-health-alert` or `client-error-alert` is missing, paused, silent for 20 minutes, failed its last run or has a hung run; when a bad verdict has no alert row of its kind inside the six-hour repeat window; when a client-error jump has not been sent; or when an interrupted drill left rows in the real history. It needs only the publishable key, runs as a step of `.github/workflows/deploy-health.yml`, and prints the queries for `cron.job`, `cron.job_run_details` and both alert tables when it fails.

### Checking a protected preview

Preview deployments sit behind Vercel Authentication, so an unauthenticated `curl` gets a `302` to `vercel.com/sso-api` on every path and tells you nothing about the build. To read one from a terminal:

1. Vercel → Project → Settings → **Deployment Protection** → **Protection Bypass for Automation**: create the secret, and save the value as `VERCEL_AUTOMATION_BYPASS_SECRET` (a project secret, never in the repository).
2. Take the host from the pull request’s `Vercel Preview Comments` check run, or from the Vercel dashboard.

```sh
bun run check:preview kryla-dobra-vnutrishnoho-svitu-git-<branch>-<hash>-shiftedtone.vercel.app
```

It prints the status and content type of `/health.json`, `/` and `/sw.js`, then reads `/version.json` and fails unless it names the expected commit — `--expect <sha>`, or the local `HEAD` by default. A `302` to `vercel.com/sso-api` means the secret is missing, wrong, or not enabled for that deployment.

The same check runs on every pull request in `.github/workflows/preview-check.yml`: it reads the preview URL from the Vercel deployment GitHub records for the pull request's commit, so it checks that build rather than a branch alias, and it is inert (a notice, not a failure) until `VERCEL_AUTOMATION_BYPASS_SECRET` exists as a repository secret.

A custom domain is not connected yet. When one is added in Vercel → Project → Settings → Domains, also add it to Supabase Auth → URL Configuration. The address itself is one value per layer: `src/content/site-url.ts` for the app (change the default, or build with `VITE_SITE_URL`), `public.deploy_site_url()` in `supabase/migrations/20261204230500_site_url_single_source.sql` for the probe and the links in every alert message, and `scripts/site-url.mjs` for the deploy checks and the two workflows that ask it — so the switch is three edits, not a search-and-replace across fourteen. `bun run verify:deploy` reads all three (the database one through `schema_snapshot()`) and fails when they name different origins, so a switch that missed a layer is red on the next deploy instead of silent.

## Database schema

The public schema was first created by hand in the Supabase dashboard, so it is now recorded in the repository:

- `supabase/migrations/20261127180000_baseline_public_schema.sql` — the tables, grants, row level security policies and the RPCs (`grow_sunflower`, `delete_my_account`, `read_shared_sunflowers`, `read_public_sunflower_stages`, `publish_sunflower`). It is idempotent, so it converges the project that already has these objects instead of failing on them; replaying it or pushing it to the existing project reproduces the same state.
- `supabase/schema-contract.json` — the same schema as a machine-checked contract: RLS flags, every policy with its `USING`/`WITH CHECK`, table and function grants, function signatures, security and `search_path`, and a few required body fragments such as the ~20 hour growth limit.

Compare the deployed database with them:

```sh
bun run db:drift          # no secret needed
```

The check reads only the PostgreSQL catalogue — no table rows, no writes. It fails on a missing or extra policy, a widened grant, a table taken out of RLS, a changed function signature or `search_path`, or a growth limit that disappeared, and names the exact table, policy or function that differs. When the deployed schema is the one you want, adopt it deliberately and review the diff before committing:

```sh
bun run db:drift --write
```

**No secret is involved.** Without a connection string the script calls `public.schema_snapshot()` — a read-only definer function from `supabase/migrations/20261201170000_public_read_checks.sql` — through PostgREST with the publishable key committed in `.env.production`, the same key the app ships. It returns exactly the catalogue rows the direct reader selects and never a table row, so the comparison and its messages are identical either way. The **Schema drift** workflow (`.github/workflows/schema-drift.yml`) runs that on every pull request to `main`, daily at 05:43 UTC and on demand: a pull request whose contract no longer matches the deployed schema fails there, before the merge, instead of on the next morning's run — the scheduled run opens or updates a `[schema-drift]` issue when something differs or the schema cannot be read. A migration therefore has to be applied to the deployed project before its pull request goes up: until it is, the job compares the new contract with the old schema, and red is the correct answer. The **Sign-up watch** (`.github/workflows/signup-watch.yml`, hourly at :27) uses the same path to call `public.signup_counts()`, which returns two numbers — accounts created in the last hour and in the last 24 hours — and nothing else; it files a `[signup-watch]` issue when the volume passes `SIGNUP_HOURLY_MAX` / `SIGNUP_DAILY_MAX` or the counts cannot be read.

Before 2026-12-01 both workflows needed the repository secret `SUPABASE_DB_PASSWORD`, which this repository never had (verified: every environment's secret list and the repository secret list were empty), so they passed without comparing or counting anything. A direct connection still works and takes precedence when one is set: `SUPABASE_DB_PASSWORD` (the password from Supabase → Project Settings → Database, which the script turns into the pooler URI because the direct host is IPv6-only) or a full `SUPABASE_DB_URL`. Use it when the function has not been deployed yet or when you want `--write` to read a database the key cannot see.

CI also runs `src/test/schema-migration-contract.test.ts`, which keeps the migrations, the contract and the generated Supabase types (`src/integrations/supabase/types.ts`) in step without a database connection. Change the migration and the contract together. The two directions are checked separately: that test reads the files, and the **Schema drift** job on the pull request reads the deployed database.

**Report retention.** `ai_reports` rows carry `reviewed_at`, which the safety triage owner sets in the Supabase dashboard when a report is handled. The delete is scheduled inside the database: `pg_cron` runs the definer function `purge_reviewed_ai_reports(90)` every day at 04:13 UTC (`supabase/migrations/20261201103000_report_retention_schedule.sql`), so reviewed rows older than 90 days go without a runner, a secret or a stored password — which is what `/privacy` promises (C3.6.7). Inspect it with `select jobname, status, return_message, start_time from cron.job_run_details order by runid desc limit 5;`. Unreviewed rows are never deleted: the **Report retention** workflow (`.github/workflows/report-retention.yml`) still fails when one has waited longer than the window, so the backlog is a person's job — that check, unlike the purge, needs the `SUPABASE_DB_PASSWORD` secret, and without it the run passes with a warning annotation instead of going red. Apply all three retention migrations before relying on any of them, and run `SUPABASE_DB_PASSWORD='…' bun run purge:reports` to call the same function by hand.

Every scheduled run is recorded: `report_retention_runs` holds the outcome, counts and error text (dashboard or service role only), and the view `report_retention_health` exposes the last run's status, time and window to anyone reading with the publishable key. `bun run check:retention` (and the first step of the retention workflow) reads that view, so a failing `pg_cron` job turns the daily run red and files an issue instead of failing silently.

**New reports.** `report_queue_health` exposes only how many reports are waiting and how old the oldest is — aggregate, no content, no author. The **Report watch** workflow (`.github/workflows/report-watch.yml`) reads it hourly with the publishable key, so it needs no secret, and keeps one open issue, `[report] A safety report needs review`, while anything is unreviewed; the issue carries the count, the age and the exact way to mark a report handled. While it stays open its body is refreshed so the count is current, and it is closed automatically once the queue reads zero — so the next report opens a new one instead of being swallowed by a stale issue. `bun run check:reports` runs the same check by hand.

## AI limits

Every AI route (story, helper, voice) is charged before the model is called, against three limits that live in Postgres rather than in memory: a five-minute burst per account, a per-account daily cap, and a whole-app daily ceiling that is the money stop. Charges are **credits, not calls**: one credit is one US dollar of model spend, and each kind has its own price (`AI_CREDIT_COST` in `src/lib/ai-quota.server.ts`), so the ceiling measures money rather than traffic. The per-account numbers live in the same file; the whole-app ceiling can be lowered without a deploy with `AI_DAILY_CREDIT_CEILING`. A call is charged when it is allowed, so a failure keeps the charge — the ceiling has to hold even when every request fails afterwards.

The counters are two deny-all tables (`ai_usage_daily`, `ai_usage_burst`) written only by the `reserve_ai_credit` definer RPC, which increments and decides in one statement, so concurrent requests serialise instead of both slipping past a limit. They record both a call count (`used`, for telemetry) and the credit spend (`cost`, which the limits are enforced on). A restart, a deploy or a second worker cannot reset them. If the RPC cannot answer, the route refuses the call: a missing limiter never means unlimited spend.

## Branch protection

`main` is protected. A pull request must pass five required checks before it can merge — **`build (22.x)`** and **`build (24.x)`** from `.github/workflows/node.js.yml`, **`pwa-update`** from `.github/workflows/pwa-update.yml`, **`drift`** from `.github/workflows/schema-drift.yml` and **`webkit`** from `.github/workflows/e2e-webkit.yml` — and be up to date with `main`. If a job name changes, update the required check name in **Settings → Branches**, or PRs can never merge. Each pull-request job also verifies that its own check is marked required, so a rename without the matching protection update fails CI with an explicit message.

Administrators are **not** exempt (`enforce_admins` is on). Required status checks reject direct pushes, and a brand-new commit cannot have a passing check before it is pushed, so every change to `main`, including a Lovable sync or an automation push, has to arrive through a pull request or a branch whose checks have already run; a straight push fails with `GH006: Required status check "build (22.x)" is failing`. If a sync does that, move the sync to pull requests rather than turning **Include administrators** off.

## Build with Lovable

Continue developing this project in the [Lovable editor](https://lovable.dev/projects/83788524-c3a7-44e7-8dfd-a1c09853ba2e).

- **Ship faster**: describe what you want to build and Lovable handles the code.
- **Stay in sync**: every change made in Lovable is committed straight to this repository.
- **Full ownership**: this code is yours. Push to `main` on GitHub and your changes sync back into Lovable, ready for your next prompt.

## Development

Install [Bun](https://bun.sh/docs/installation), then run:

```sh
bun install --frozen-lockfile
cp .env.example .env.local   # public Supabase values; .env.local is not tracked
bun run dev
```

`.env.local` is local and untracked, so a stale copy can never quietly become the build a host serves — that is how a committed `.env` kept production pointed at an unreachable backend. The Supabase URL and publishable key are public by design (row level security protects the data), and the service role key never belongs in any of these files.

Production builds take their two public values from the tracked `.env.production`. Vercel used to carry one more Supabase variable, a runtime `SUPABASE_URL` pointing at another project (`vnfroqbkxvomvgtamnpf`); it was removed on 2026-12-08, and the serving deployment `50e48a1` reports `database.runtimeProject: null` on `/health.json` with the real project still reachable. `src/lib/supabase-env.ts` prefers the build-time project either way and only logs a differing runtime host. Moving the two public values into Vercel → Project → Settings → Environment Variables as `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` and `VITE_SUPABASE_PROJECT_ID` is what allows `.env.production` to be deleted; until then, deleting it builds a client with no backend.

## Validation

```sh
bun run build
bun run lint
bun run test
bun run verify:deploy
```

### Browser smoke test (WebKit / iPhone)

jsdom cannot answer the Safari questions this app keeps running into — whether a muted film really starts, whether pausing and resuming leaves the label and the picture agreeing, whether the inline attributes that keep iOS from taking the film fullscreen are actually set. `e2e/video-smoke.spec.ts` runs the app in Playwright's WebKit at an iPhone 14 viewport and covers the four recorded surfaces: the cartoon player (`/watch`), the sky story (`/sky/lantern`), the character loop (`/friends`) and the garden growth film (`/garden`).

```sh
bun run test:e2e:install   # once: downloads WebKit and its system libraries
bun run test:e2e
```

The config starts the dev server on port 5199 unless `E2E_BASE_URL` points at one that is already running. Each check waits for metadata, uses the app's own tap-to-play control when WebKit refuses autoplay, then asserts that `currentTime` advances, that `playsinline` and `muted` are set, that no `/media/video/` request failed, and that no media error reached the console.

`.github/workflows/e2e-webkit.yml` runs the same suite on every pull request, but against the pull request's own build: it runs `bun run build:pwa-test`, serves that bundle with `scripts/serve-build.mjs`, then points `E2E_BASE_URL` at it. That script exists because Nitro's node server sends whole files and never advertises `Accept-Ranges`, and WebKit will not stream an mp4 from such a server — the films stalled at 0.1s and the character loop fell back to its still portrait. It answers byte ranges for `.output/public` and proxies everything else to Nitro. Because the suite now tests the code being merged, `webkit` is a required check: a red run means this pull request broke a film, and a fix goes green before it ships, whereas a deployed site that regressed only goes green after the fix is out. To play what production is actually serving, run it from your machine with `E2E_BASE_URL=https://kryla-dobra-vnutrishnoho-svitu.vercel.app bun run test:e2e`.
