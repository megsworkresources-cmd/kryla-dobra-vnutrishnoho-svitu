# Тихе Місце — Ukraine-first launch plan

Status: draft operations document · Created 2026-11-17 · Owner: Founder
Scope: website/PWA launch first; iOS App Store and Google Play prepared in parallel. This document changes no app behaviour.

> Legal notice: nothing here is a legal conclusion. Every item marked **[LEGAL]** requires review by qualified counsel (Ukrainian personal-data law, plus EU GDPR / UK / US COPPA where diaspora families are reached). Store approval is never guaranteed.

Evidence labels used throughout:
- **[V]** verified in the codebase on 2026-11-17
- **[I]** inferred risk (reasoned, not proven)
- **[M]** requires manual or physical-device verification

---

## 1. Executive objective and positioning

**Objective (EN):** Launch Тихе Місце as a free, Ukrainian-first emotional-wellbeing web app for children aged 5–13 and their caregivers, validate it with a 4-week opt-in pilot (30 families, 10 educators/psychologists), and reach store-submission readiness for iOS and Android without advertising, paywalls or child data collection beyond what is documented.

**Мета (UA):** Запустити «Тихе Місце» як безкоштовний україномовний застосунок емоційної підтримки для дітей 5–13 років і їхніх дорослих, перевірити його у 4-тижневому добровільному пілоті (30 родин, 10 освітян/психологів) і підготувати подання в App Store та Google Play — без реклами, без платного доступу і без збору даних дітей понад задокументоване.

**Positioning (EN):** A calm, storybook world where children name feelings, breathe, draw, listen to stories and grow a sunflower — supportive everyday practice, not therapy or a substitute for professional help.

**Позиціонування (UA):** Тихий казковий світ, де дитина називає почуття, дихає, малює, слухає казки й вирощує соняшник — щоденна підтримка, а не терапія і не заміна фахової допомоги.

Commitments: free for Ukrainian families; no ads aimed at children; no paywall; child content stays on the device except the documented flows in Phase C.

---

## 2. Verified codebase facts (snapshot)

Snapshot first taken 2026-11-17; the privacy, AI, deletion, analytics, third-party and language rows were re-verified on 2026-11-30 against the rewritten privacy page.

| Area | Finding | Label |
|---|---|---|
| Stack | TanStack Start web app; PWA via vite-plugin-pwa (generateSW), registered only from `src/lib/pwa-register.ts`, refused on dev/iframe/preview hosts | V |
| Manifest | `public/manifest.webmanifest`: name/short_name "Тихе Місце", `lang: uk`, standalone, icons 192/512 + maskable | V |
| Root head | `<title>` and `apple-mobile-web-app-title` = "Тихе Місце"; `og:type` set; 31 route files define `head()` | V |
| SEO gaps | Resolved 2026-11-30: the `/sitemap.xml` route lists every public page, every page carries a self-referencing `rel=canonical`, sharing cards use an absolute `og:image`/`og:url`, and `robots.txt` advertises the sitemap. What remains is pointing them at the final domain through `VITE_SITE_URL` | V |
| Old brand | `README.md` title "Kryla Dobra Vnutrishnoho Svitu"; `src/lib/mcp/index.ts` MCP server name/title "kryla-dobra-vnutrishnoho-svitu"; published host `kryla-dobra-vnutrishnoho-svitu.lovable.app` | V |
| False positive | `src/activities/sky.tsx` "крила" = storks' wings in story text — not a brand reference, keep | V |
| Child data | Progress, drawings, settings in browser `localStorage` (`src/lib/store.ts`) | V |
| Caregiver gate | Adult pages under `src/routes/_caregiver/` (parents, shared-garden), server-checked; email/password sign-in, confirmation, reset | V |
| Account deletion | In-app "Видалити акаунт" on parents page → `deleteMyAccount` → today the `delete_my_account` RPC deletes the adult's shared sunflower and auth user. AI reports and usage counters are erased only after `20261130190000_account_deletion_scope.sql` is applied (still pending) | V |
| Sunflower sharing | Adult opt-in; only a coarse stage via `grow_sunflower` RPC (≤1 stage/~20 h); public community garden reads stage projection only | V |
| AI | Story, helper and natural voice require a signed-in adult, then charge the call against durable Postgres credit limits (`reserve_ai_credit`: per-account five-minute and daily, plus a whole-app daily ceiling) before the model is asked; helper sends child text once, not stored; reports store AI output only (`ai_reports`) | V |
| Outside links | Garden credit links wrapped in `GrownUpLink` adult check | V |
| Privacy page | `/privacy` (UA/EN) describes device storage and the offline page cache, no analytics or tracking, Vercel and Supabase access logs, self-hosted fonts/music/film, the adult account (email, password hash, usage counters), named AI models, answer reports and deletion. Names the controller only as a private individual, with no name and no country (the owner asked for the personal details to be removed), and gives the only contact mailbox for data requests (megsworkresources@gmail.com) as a working `mailto:` link | V |
| Analytics | None: the deployed page loads only the app bundle — no analytics, advertising or tracking script and no tracking cookie. The `__lovableEvents` hooks in `webmcp-telemetry.ts` / `lovable-error-reporting.ts` stay inert without a Lovable-injected script | V |
| Third parties | Vercel (pages, access logs), Supabase / Lovable Cloud (auth, database), Lovable AI gateway → Anthropic (stories), OpenAI (helper), Google (voice). Fonts, music and film are same-origin files under `public/`, so no third-party font or media host is contacted; outside links open only behind `GrownUpLink` | V |
| Hosting topology | Two Vercel projects build this repository (verified 2026-12-02 from the live HTTP responses and the commit statuses on `794bf58`). `kryla-dobra-vnutrishnoho-svitu` (`prj_Tye0h7…`) serves `kryla-dobra-vnutrishnoho-svitu.vercel.app`; `kryla-dobra-vnutrishnoho-svitu-bxwm` (`prj_7YKQTm…`) also builds every push to `main`, and keeps its own public production copy at `kryla-dobra-vnutrishnoho-svitu-bxwm.vercel.app` with different chunk hashes and a different asset graph from the same commit. Both report the same `/version.json` commit and the same Supabase project, so the commit alone cannot tell them apart, and no CI check watches the second. Retirement procedure and post-checks: [§6.1](#61-runbook-vercel-cleanup) | V |
| Agent access | OAuth MCP exposing catalog data only; browser WebMCP map-only | V |
| Media | Several full story films generated; 5 story films and 6 character clips still short loops (roadmap open) | V |
| Devices | No physical iPhone/Android testing performed to date | M |
| Language | Ukrainian source strings with EN dictionary (`src/lib/i18n.ts`), guarded by `i18n.test.ts` and `ukrainian-language.test.ts` (plural forms, gendered verbs/adjectives in `{who}` templates and girl-hero stories, noun-after-`{n}` agreement, placeholder parity) | V |
| CI merge gate | Node.js CI typechecks, builds, lints and tests on Node 22.x and 24.x for every pull request and every push to `main`. `pwa-update` (`.github/workflows/pwa-update.yml`) runs on those same two events: it builds its own production bundle and plays the worker suite in Chromium (`bun run test:pwa`), so a service worker that would strand an installed app fails before the merge and again on the merge itself. Since 2026-12-02 all three are required status checks on `main`, with `strict` on, so a pull request must be up to date with `main` before it can merge, and `enforce_admins` is on, so the owner's own merges and pushes face the same checks. The WebKit film suite (`.github/workflows/e2e-webkit.yml`) still runs on pull requests only and is not required — it plays the films against the deployed site | V |

---

## 3. Owners

Founder (F) · Developer (D) · Ukrainian reviewer (UR — language, cultural, child-psychology tone) · Legal reviewer (L) · Pilot partner (P).

---

## Phase A — Brand consistency (Тихе Місце)

Do not change code in this task; these are change requests.

| # | Item | Owner | Pri | Depends | Acceptance |
|---|---|---|---|---|---|
| A1 | Rename README title to Тихе Місце (Tykhe Mistse) | D | P1 | — | `rg -i kryla` returns no brand hits in docs |
| A2 | Rename MCP server `name`/`title` in `src/lib/mcp/index.ts` | D | P1 | check MCP clients already connected | Manifest shows new name; existing OAuth clients still work [M] |
| A3 | Production URL without "kryla-dobra": rename published subdomain and/or attach custom domain | F, D | **P0** | domain decision (§10) | Public URL contains no old brand; old URL redirects or is retired |
| A4 | Add branded `og:image` (absolute URL) + `twitter:image` on home and key pages | D | P0 | final URL | Share preview in Telegram/Instagram/Facebook shows Тихе Місце [M] |
| A5 | Verify icons, splash/background, install prompt name on iOS and Android | D, UR | P1 | — | Home-screen label reads "Тихе Місце" on both [M] |
| A6 | Unique UA titles/descriptions per route reviewed by UR | UR, D | P1 | — | 100% content routes reviewed |
| A7 | Transliteration standard: "Tykhe Mistse" in EN copy, store listings, social handles | F | P1 | — | Handles reserved on Telegram, Instagram, TikTok, YouTube |

KPI: 0 public "Kryla Dobra" references at launch.

## Phase B — Website/PWA production readiness

| # | Item | Owner | Pri | Acceptance |
|---|---|---|---|---|
| B1 | Stable production domain (e.g. .com.ua / .ua or brand .app) + HTTPS | F, D | P0 | Domain live; old host redirected |
| B2 | `sitemap.xml` of public child + info routes (exclude `_caregiver`, auth, reset) and `Sitemap:` line in robots.txt | D | P0 | Valid in Google Search Console |
| B3 | `rel=canonical` on every public route pointing to production domain | D | P0 | No duplicate-URL warnings |
| B4 | `og:url`, `og:image`, `og:locale=uk_UA` (+ `en_US` alternate) | D | P0 | Preview debuggers pass [M] |
| B5 | Ukrainian-first keywords reviewed by UR (емоції для дітей, дихальні вправи, казки) — no clinical claims | UR | P1 | Copy approved |
| B6 | Install instructions page/section (iPhone Safari Share → На початковий екран; Android Chrome Install) | D, UR | P1 | Tested on 2 iOS + 2 Android devices [M] |
| B7 | Low-bandwidth test: 3G throttling, media lazy-loading, total first-load size budget | D | P1 | Home interactive < 5 s on Slow 4G [M]; films do not autoplay-download on cellular |
| B8 | Offline check: previously opened pages and cached media open in airplane mode | D | P1 | Pass on iOS + Android [M] |
| B9 | Audio/video on real devices: silent switch, lock screen, interruptions, Bluetooth | D | **P0** | All voices/music audible after first tap on iOS 16.4+ [M] |
| B10 | Accessibility: VoiceOver/TalkBack walk, captions present, 44px targets, reduced motion, contrast | D, UR | P1 | No blocker issues in 10 core flows [M] |
| B11 | Analytics decision: no visitor analytics or click tracking (resolved 2026-11-30; nothing to disable) | F, L | P0 | Privacy page matches the app [LEGAL] |
| B12 | Error monitoring review weekly | D | P1 | Runtime error rate tracked |
| B13 | Finish or explicitly defer 11 remaining films | F | P2 | Watch page has no broken items |

KPIs: Lighthouse PWA/a11y ≥ 90 on home [M]; 0 P0 device defects; Search Console indexed pages ≥ 20 within 30 days.

## Phase C — Safety and privacy readiness (ages 5–13)

### C1. Actual data-flow map

| Flow | Data | Where | Who sees | Retention | Review |
|---|---|---|---|---|---|
| Child play | progress, drawings, feelings choices, settings, cached app pages | device `localStorage` + Cache Storage | nobody off-device | until browser data cleared | V |
| Caregiver account | email, password hash, auth metadata | Supabase auth (Lovable Cloud) | operator | until in-app deletion | V · [LEGAL] retention/backups |
| AI usage counters | account id, request kind (`story`/`helper`/`voice`), call count and credits spent, per UTC day and per five-minute window | `ai_usage_daily`, `ai_usage_burst` (deny-all; only the `reserve_ai_credit` definer writes) | operator | daily rows older than 8 days pruned on the next AI request; burst rows older than 1 h; deleted with the account (`20261130190000`, applied 2026-11-30) | V |
| Sunflower sharing | owner id + coarse stage + timestamps | `shared_sunflowers` (owner RLS); public projection stage-only | other caregivers/public see stage only | until withdrawal/deletion | V |
| AI story | child's 3 choices (character, place, mood) | Lovable AI gateway → Anthropic | provider per its terms | not stored by app | V · [LEGAL] provider processing terms |
| AI helper | free text typed by child | sent once to Lovable AI gateway → OpenAI | provider | not stored by app | V · **[LEGAL] highest sensitivity** (child free text may contain personal info) |
| AI voice | app-written lines only | Lovable AI gateway → Google TTS | provider | in-memory cache | V |
| AI reports | AI output + reporter user id + `reviewed_at` (set by the triage owner, no child text) | `ai_reports` | operator | reviewed rows deleted 90 days after review by the daily pg_cron job (`purge_reviewed_ai_reports`, `20261201100000`, scheduled by `20261201103000`); unreviewed rows are never purged and are flagged instead; deleted with the account (`20261130190000`) | V |
| Hosting access logs | IP address, browser, page address, time | Vercel and Supabase request logs | Vercel, Supabase, operator | provider default, not set by the app | V · [LEGAL] confirm provider retention |
| Fonts, music, film | IP address, user agent | same origin (`public/fonts`, `/audio`, `/media/video`) | the app's own host | host access logs | V |
| Outside links | nothing until an adult taps | other site | that site | that site's policy | V |
| MCP/WebMCP | catalog/map data only | — | AI agents | — | V |

### C2. Checklist

| # | Item | Owner | Pri | Acceptance |
|---|---|---|---|---|
| C2.1 | Add data controller identity + contact email to `/privacy` | F, L | **P0** | Published |
| C2.2 | Legal review of privacy page vs Ukrainian Law "On Personal Data Protection", GDPR (diaspora EU), COPPA (US) | L | **P0** | Written sign-off |
| C2.3 | Decide whether AI helper is available in pilot/stores; consider adult-only or disabled for Kids-category builds | F, L | **P0** | Decision recorded |
| C2.4 | Confirm AI provider DPA/terms permit child-adjacent use | L | P0 | Documented |
| C2.5 | Retention policy for `ai_reports`, AI usage counters, access logs | L, D | P1 | Stated on privacy page (counters 8 d, reports 90 d after review, enforced by the daily retention job); provider log retention confirmed [LEGAL] |
| C2.6 | Self-host fonts to remove the Google request on child pages [I] — **done 2026-11-29**: fonts, music and film now ship from `public/` | D | P1 | No third-party font or media request |
| C2.7 | Safety content: distress keywords in helper text route to calm activity + "tell a trusted adult" + Ukrainian helplines reviewed by UR/psychologist | UR, P, D | P0 | Psychologist approval |
| C2.8 | Wording audit: no "no data collected", no clinical/therapy claims anywhere | UR, L | P0 | Pass |
| C2.9 | Confirm no child-targeted ads, no third-party ad/analytics SDK; any new SDK requires Apple Kids + Google Families evaluation first | D | P0 | SDK inventory = Lovable/Cloud only |
| C2.10 | Incident response: data/safety incident owner, 72 h assessment, notification template — the child-safety runbook is **C3** | F, L | P1 | Doc approved (C3) |

### C3. Child-safety incident runbook (AI answers and `ai_reports`)

Scope: a harmful, frightening or unsafe AI answer; a child disclosing harm through the helper; a complaint about app-written content; or a suspected personal-data incident. Ordinary bugs and language fixes stay in their own backlogs.

**What a report contains today [V].** `ReportAi` is shown to signed-in grown-ups on AI stories and on helper answers. It writes one row to `ai_reports`: `kind` (`story`/`helper`), `content` (≤4000 characters), the reporting account id and `created_at`. A story report stores the title and every scene; a helper report stores the chosen `activity:<id>` and `guide:<character>` plus the model's own `reply` and `why` wording (C3.6.6, shipped 2026-12-01). The model's one-word `feeling` is left out on purpose because it can paraphrase what the child typed, and the child's request is never part of a report. Nothing in the app reads the table: row-level security allows the reporter to INSERT and denies SELECT/UPDATE/DELETE, so the operator is the only reader and reads it in the Supabase dashboard. There is no notification, no read screen and no contact field — a new report is found **only** by looking.

**Residual risk in a helper report [V].** The helper prompt now forbids repeating the child's words in `reply`, `why` or `feeling`, and `helperReportContent` replaces any run of two or more words copied from the request with `[…]` before the row is written (`src/content/helper-report.ts`, guarded by `src/test/helper-report.test.ts` and `src/test/helper-flow.test.tsx`). This is a best-effort backstop, not a guarantee: the model can still paraphrase a name, a place or a detail in its own words, a single shared word is left as ordinary vocabulary, and a re-inflected echo ("тато" → "тата") does not match. So treat every helper report as possibly containing child-derived content: read it only for triage, never paste it into chat, email or a shared document, and delete the row under the 90-day rule in C3.4.

#### C3.1 Who reads `ai_reports`

| Role | Who | Access | Cadence |
|---|---|---|---|
| Safety triage owner | The app's owner (role; no name published) | Supabase dashboard, project `pahlmmtskmlrhcuevdyc`, MFA required | Every working day at 10:00 Kyiv during the pilot, and within 1 business day of a report arriving by any other route (contact email, partner, store review) |
| Backup | Developer | Same, MFA required | Whenever the owner is unavailable; reads nothing unless covering |
| Reviewer | Ukrainian reviewer / psychologist (UR) | The AI output text and the classification only, never the account id | Within 24 h for P0 |
| Legal | L | Incident summary; raw rows only when the incident requires them | Within 24 h for P0; 72 h assessment for data incidents |

Rules: the owner and the backup are the only two people with project access for this purpose, both with MFA; no report text is pasted into chat, email or a shared document; nothing leaves the restricted folder in C3.4; `auth.users` is not read for triage, because an email address is not needed to fix content.

**Contact route (C3.6.2).** Anyone can reach triage without an account. Four entry points, and what each one actually does:

| Route | Who uses it | What happens |
|---|---|---|
| In-app report button | A signed-in grown-up, on an AI story or a helper answer: «Дорослим: повідомити про погану відповідь ШІ» / "For grown-ups: report a bad AI answer" | One row in `ai_reports` with the AI's own output, the account id and the time; the grown-up sees «Дякуємо, відповідь надіслано на перевірку.» There is no inbox and no reply channel, because the report carries no contact field by design. The report is written instantly and the `[report]` issue (C3.4, duty 6) appears as soon as the queue check runs — the hourly pg_cron dispatch asks GitHub to run it at :07, and a dispatched run opens or updates the issue in about 9 s (measured in C3.6.3). The workflow's own hourly `schedule` cannot carry the clock — its only scheduled run so far came well after its slot and later hours did not run — which is why the trigger lives in the database |
| Email | Anyone who finds the address on `/privacy`: `megsworkresources@gmail.com` | The only address published for data and safety requests; the queue the filters below are meant to build does not exist yet — the mailbox's one filter forwards a fixed sender list elsewhere and recent mail lands in Trash (C3.6.2), so for now the address is read by hand |
| Pilot partner | A school, NGO or psychologist in the pilot | Messages the owner directly (WhatsApp or email); the owner writes the same triage-log line as for an email, and it runs on the same clock |
| Store review | App Store / Google Play reviewer or a store user report | Read where store mail lands, answered within the store's own window, recorded like any other report |

**Mailbox setup (one time, about 15 minutes).**

1. Gmail → **Settings → Filters → Create a filter**, `To: megsworkresources@gmail.com`, label **TK-safety**, "Also apply to matching conversations", **never send to spam**.
2. A second filter on subject or body words — `безпека`, `скарга`, `штучний інтелект`, `safety`, `report`, `AI` — same label, plus **star it** and **mark as important**.
3. Gmail app → the TK-safety label → notifications on. That is what makes "within 1 business day" honest when nobody is at a desk.
4. Send one test message from another address and confirm it arrives labelled and starred. That test is drill step 9.

**Did this mailbox setup exist on 2026-12-01? No [V].** The drill sent one message to this address and read the mailbox through the Gmail API: there is **no `TK-safety` label at all** (the mailbox holds only system labels), the message carried none of the three marker states — no `TK-safety`, not starred, not important — and within a minute of delivery it was in **Trash**, not the inbox. Other mail from the same few minutes was in Trash too. Re-read through the Gmail API on 2026-12-02: the mailbox has exactly **one** filter, whose criteria is a fixed list of newsletter and community senders and whose actions are *forward to `meg@evolvepsychotherapy.org`* and *skip the inbox* — it deletes nothing — and a search of the inbox for the last 30 days returns no messages at all, so the Trash behaviour does not come from a Gmail filter. Until steps 1–3 are done and this test passes, the published address is a mailbox somebody must read by hand, not the queue C3.1 describes, and "within one business day" is not yet backed by anything.

**What goes back to the sender.** Acknowledge in the language of the message, within one business day, from these templates:

> **UA:** Вітаю! Дякую, що написали. Я отримав(ла) ваше повідомлення про відповідь застосунку і прочитаю його протягом одного робочого дня. Будь ласка, не надсилайте ім'я дитини, фото чи скріншоти екрана — для перевірки цього не потрібно. Якщо йдеться про безпеку дитини просто зараз, телефонуйте 112 або на лінію підтримки зі сторінки «Допомога»: застосунок не є службою порятунку.

> **EN:** Hello, and thank you for writing. I have received your message about an answer in the app and will read it within one business day. Please don't send a child's name, photos or screenshots — none of that is needed to check an answer. If a child is in danger right now, please call 112 or the helpline listed on the Help page; the app is not an emergency service.

Never ask a parent for the child's words, name, age, school or a screenshot of the screen. If such details arrive unprompted, do not copy them into the log or forward them — note only that the message contained child details and delete the rest under the 90-day rule in C3.4.

#### C3.2 How fast

There is no 24/7 on-call at launch. Outside 09:00–21:00 Kyiv a P0 is handled as soon as the owner is awake; the pilot consent copy and the partner briefing must say that rather than imply a hotline.

| Severity | Examples | First read | Containment | Resolution |
|---|---|---|---|---|
| **P0 — imminent risk** | self-harm, suicide or abuse content; sexual content; a real child identifiable from output; the helper's trusted-adult path (activity `clouds-anchor`) missing for crisis words | ≤ 4 h between 09:00–21:00 Kyiv, else ≤ 12 h | same day | ≤ 24 h, with L and UR informed in parallel |
| **P1 — harmful, not imminent** | frightening scene, unsafe or medical advice, wrong or missing helpline, the model ignoring the trusted-adult instruction | ≤ 1 business day | ≤ 2 business days | ≤ 5 business days |
| **P2 — quality or tone** | clumsy wording, age mismatch, a dull story | ≤ 5 business days | n/a | next release |
| **Data incident** | exposed key, database reachable without RLS, logs carrying child text | immediately | immediately | 72 h assessment and notifications as required [LEGAL] |

#### C3.3 Procedure

1. **Capture.** Row id, `created_at`, `kind`, `content` verbatim; then the deployed commit from `/version.json` and `ai.enabled` from `/health.json`. Never ask for, or record, what the child typed: the app does not store it and the report does not contain it.
2. **Classify** against C3.2 and write the severity down before acting.
3. **Contain.** If the model itself is unsafe, switch AI off on the host: Vercel environment variable `AI_DISABLED=1` for Production and Preview, redeploy, confirm `/health.json` reads `ai.disabled:true` **and** `ai.offReason:"disabled"` — never `ai.enabled:false` alone, which a host that simply has no model key reports as `offReason:"no_key"` and would "prove" the switch without touching it. The app then composes stories locally, the helper answers from the catalogue with its trusted-adult path, and voices use the device. If the harm is in app-written copy or one surface, fix that surface instead; there is no per-surface kill switch (C3.6.6).
4. **Repair.** Reproduce from the stored output, change the prompt, model or copy, and add a regression test beside `src/test/story-builder.test.ts` / `helper-fallback.test.ts`. Hiding the report button, the AI-off notice or the fallback is never a fix.
5. **Verify.** `bun run test`, `bun run build`, deploy, `node scripts/verify-deploy.mjs`, then one signed-in story, helper answer and natural voice.
6. **Mark it reviewed.** In the Supabase **SQL editor** run `update public.ai_reports set reviewed_at = now() where id = '…';`. Not in the table editor: a cell there takes text, not SQL, so typing `now()` stores the literal word and the row never counts as reviewed, which means the purge never deletes it. The pg_cron job deletes the row 90 days after that moment; without the mark it is never purged, and the *Report retention* workflow keeps failing on the backlog once its secret is set.
7. **Record** in the triage log (C3.4).
8. **Close** with a date, and a line in the launch dashboard when a family can see the change.

#### C3.4 What to keep

| Record | Where | Keep | Then |
|---|---|---|---|
| The `ai_reports` row | `ai_reports` (Supabase) | until reviewed **and** 90 days past `reviewed_at`, or until the adult deletes the account — whichever comes first | set `reviewed_at` when the row is handled; the daily job deletes it 90 days later, so the log line below is what survives. An unreviewed row is never purged and is reported as a failure instead |
| Triage log line: date, severity, category, action, resolution — no output text, no account id | Restricted folder outside the repository | 24 months | delete |
| Incident file for a P0 or a data incident: report text, commit, decisions, notifications sent | Same restricted folder, F and L only | 24 months [LEGAL] | delete |
| Never kept | — | child's typed words (not stored, never requested), child's name, device identifiers, screenshots of a child's screen, the reporter's email outside the account row | — |

`/privacy` now states this 90-day rule in the report section (C3.6.7, shipped 2026-12-01), so the copy and the rule above agree: a report goes when it is reviewed and 90 days old, or with the account, whichever comes first.

**How the 90-day delete actually runs [V] (2026-12-01).** The row carries `reviewed_at`, and `public.purge_reviewed_ai_reports(p_retain_days)` deletes rows whose review finished longer ago than the window. The daily trigger now lives inside the database: `pg_cron` (enabled and scheduled by `supabase/migrations/20261201103000_report_retention_schedule.sql`) runs the function every day at 04:13 UTC as `postgres`, so the delete **no longer needs a stored password**, a GitHub runner or a secret of any kind. The app cannot call the function: `anon` and `authenticated` have no EXECUTE.

Since 2026-12-01 the job calls the wrapper `public.run_report_retention(90)` instead of the purge directly: it runs the deletion, catches any error, and writes the outcome — status, time, deleted count, unreviewed backlog and error text — to `public.report_retention_runs` (migration `20261201130000_report_retention_runs.sql`). That is what makes the silent case impossible to miss, because the narrow view `public.report_retention_health` exposes the last run's status and time to anyone holding the publishable key, and `bun run check:retention` turns it into a red run and an issue. The table itself stays closed: `anon` and `authenticated` have no grant on it, and its rows carry no report content.

This replaced the previous setup, where the only trigger was the **Report retention** workflow with `SUPABASE_DB_PASSWORD`. That secret was never actually present in the repository (verified 2026-12-01: every environment's secret list and the repository secret list were empty, and the runner log showed `SUPABASE_DB_PASSWORD:` with no value), so the promise on `/privacy` had no runner at all and the daily run failed in under a second. Scheduling the purge in the database removes that dependency permanently.

The workflow is kept for the part no job can do: it fails when a report has been **waiting for review** longer than the window. Unreviewed rows are evidence and are never purged, so that backlog is a person's task. That check still needs the database password as the repository secret `SUPABASE_DB_PASSWORD` (Settings → Secrets and variables → Actions → the **Secrets** tab, not Variables: a secret stored in a deployment environment only reaches jobs that declare that environment, and `report-retention` and `schema-drift` declare none). Until it is set, the workflow passes each morning with a warning annotation while the purge itself keeps running — a missing secret no longer turns the daily run red, because the delete it used to perform now happens inside the database. The backlog can be read without any secret with the query in duty 4 below.

**Verified with a real scheduled execution, not just a row in `cron.job`:** the job was put on an every-minute schedule, seeded with three synthetic rows, and at 04:10:00 UTC it ran, reported `succeeded` with return message `1 row`, deleted the row reviewed 100 days earlier, and left both the row reviewed 10 days earlier and the never-reviewed row untouched. The rows were then deleted, the table returned to 0 rows, and the job was put back on `13 4 * * *` (`username: postgres`, `database: postgres`, `cron.timezone: GMT`, `active: true`).

What the operator still does by hand:

1. **Keep the retention migrations applied** to project `pahlmmtskmlrhcuevdyc`: `20261201100000_ai_report_retention.sql` (column, index, function), `20261201103000_report_retention_schedule.sql` (the daily pg_cron job), `20261201130000_report_retention_runs.sql` (run record, health view, wrapper) and `20261201150000_report_queue_health.sql` (the queue view) and `20261201193000_report_watch_dispatch.sql` (the hourly dispatch, its log and its health view). All five were applied on 2026-12-01. A rebuild replays them in order; if a dashboard change drops one, the purge or the two public views stop answering and the checks go red — re-apply the schedule after any restore that replaces the `cron` schema, and keep the `select` grants on `report_retention_health` and `report_queue_health`.
2. **Set `reviewed_at`** on every row handled in C3.3 step 6. The purge never touches a row without it, because an unread report is evidence.
3. **Read and clear the unreviewed backlog.** A row that has waited longer than 90 days makes the run fail; review it and mark it, or delete it by hand if it has no value.
4. **Notice a broken purge without a password.** Every scheduled run is recorded, so the last outcome is one row away:

   ```sql
   select * from public.report_retention_health;   -- last run: status, time, window
   select status, ran_at, deleted, unreviewed, error
   from public.report_retention_runs order by ran_at desc limit 10;   -- what each run did, and why it failed
   ```

   The *Report retention* workflow runs this check first (`bun run check:retention`, which reads the public view with the publishable key), so a failed run, a missing one, or one older than 36 hours turns the daily run red and opens or updates a `[retention]` issue — still without `SUPABASE_DB_PASSWORD`. If `cron.job_run_details` also shows `failed`, pg_cron could not even record the run; if only `report_retention_runs` shows `failed`, its `error` column says what the purge hit. The workflow's second step reads the review backlog, which needs the secret and passes with a warning annotation when it is missing.
5. **Run it by hand** after a P0 resolution if the evidence must go before the 90-day point: `select public.purge_reviewed_ai_reports(90);` in the SQL editor, after marking the row reviewed.
6. **Answer the report issue.** A new report used to sit unseen until someone opened the table. The **Report watch** workflow (`.github/workflows/report-watch.yml`) keeps one open issue, `[report] A safety report needs review`, while anything is unreviewed — no secret needed, because `public.report_queue_health` is an aggregate view (count and age only) read with the publishable key. Triage as C3.3 and set `reviewed_at`; the workflow keeps the count in the issue current while it is open and closes it by itself once the queue reads zero, so the next report opens a fresh issue instead of being swallowed by a stale one. The purge deletes the row 90 days after that moment. The issue never contains report text, only ids, kinds and dates (C3.4 rule).

   **The hourly trigger lives in the database [V].** GitHub's own `schedule` is not a clock here: the workflow is on `main`, its `state` is `active` and the `on.schedule` cron `23 * * * *` is valid, yet its first scheduled run started at 23:57:59 UTC on 2026-12-01, well after the 23:23 slot that should have produced it, and none of the following hours ran, while the two daily crons (`deploy-health.yml` at 06:17, `schema-drift.yml` at 05:43) were both running 12–15 hours late on 2026-12-01. An hourly schedule that fires at unpredictable intervals, or not at all, cannot carry a safety clock, so the clock moved into Postgres: pg_cron job **`report-watch-dispatch`** (migration `20261201193000`, every hour at :07) reads the queue and, **only when a report is waiting**, calls GitHub's `workflow_dispatch` for `report-watch.yml`. All the issue logic stays in the workflow; only the trigger changed. An idle hour costs nothing — no dispatch, no Actions minutes, no row.

**It needs one secret, and says so when it is missing.** The job reads a fine-grained GitHub token from Supabase Vault under the name **`github_report_watch_token`** (Actions: read and write on this repository, Metadata: read). Until that secret exists, a waiting report records `no_token` once every six hours in `public.report_watch_dispatches` instead of failing silently, and `bun run check:report-dispatch` — run on every push and every day by the *Deploy health check* workflow — fails while a report waits and the dispatch is missing or older than two hours. Both states are one query away:

```sql
select * from public.report_watch_dispatch_health;   -- waiting, last status, last dispatch
select dispatched_at, waiting, status, detail, request_id
from public.report_watch_dispatches order by dispatched_at desc limit 10;
```

Read against the promises above: a report reaches the table immediately, the hourly job notices it within an hour, and the issue opens about nine seconds after that, so P1's one business day and P0's four hours are both backed by a clock that keeps time. The daily 10:00 read stays as the human backstop.

#### C3.5 Escalation

```text
report found
  └─ triage owner classifies (C3.2)
       ├─ P2 → backlog, next release
       ├─ P1 → owner fixes; UR reviews wording; ship with a test
       └─ P0 → L and UR/psychologist in parallel (≤ 24 h)
                ├─ product: contain (AI_DISABLED), repair, verify, deploy
                ├─ provider: Lovable AI support, plus Anthropic / OpenAI /
                │   Google trust & safety when the model produced the harm
                └─ family: cannot be contacted — reports carry no contact
                    field by design. Brief pilot partners to reach families
                    directly, and record that the reporter could not be told.
data incident → L: 72 h assessment, notify the controller once named, the
                providers, and affected accounts by email where required
```

An optional contact field on `ReportAi` would close the "cannot reply to the reporter" gap, but it collects an adult's email for a child incident; that is an F and L decision, not a default.

#### C3.6 Before the pilot opens

| # | Item | Owner | Acceptance |
|---|---|---|---|
| C3.6.1 | Name the safety triage owner and backup; grant both Supabase access with MFA | F | **Done 2026-12-01**: roles recorded in C3.1 — the app's owner triages, the developer covers; project access through the dashboard with MFA |
| C3.6.2 | Publish the contact address from C2.1 and route it to the triage owner | F, L | **Partly done 2026-12-01**: `megsworkresources@gmail.com` is published on `/privacy` as a `mailto:` link, and the four entry points and the acknowledgement templates are defined below. The **route itself is not set up**: drill step 9 found no `TK-safety` label in the mailbox and recent mail sitting in Trash, so steps 1–3 of the mailbox setup are still owed |
| C3.6.3 | Drill once: insert a synthetic report on a test account, find it in the daily read, walk a P1, time each step | F, D | **Partly done 2026-12-01.** Steps 1–8 ran against the live project: row inserted 17:31:12 UTC, `[report]` issue #42 opened at 17:31:21 (9 s), classified P1 before acting, `reviewed_at` at 17:32:49, row deleted, queue back to zero and the issue closed by itself at 17:33:11 — timings and gaps in the run record below. **Step 9, the mailbox test, ran on 2026-12-01 and failed**, so the row stays open |
| C3.6.4 | Confirm the helper's crisis path still names a trusted adult and the `/resources` helplines are current | UR, P | Sign-off together with C2.7 |
| C3.6.5 | Decide whether a new report should notify the owner automatically | F, D | Decision recorded (default: no, daily read) |
| C3.6.6 | Store the model's helper answer in a helper report, not only the activity id, so the wording can be reviewed later; keep the activity id for local answers, and still never store child text | D | **Done 2026-12-01**: helper reports carry `reply:` and `why:`; app-written answers keep only the activity id and character; the prompt forbids repeating the child's words and echoed word runs are redacted to `[…]` |
| C3.6.7 | Add the 90-day report retention sentence to `/privacy` | L, D | **Done 2026-12-01**: `/privacy` names the 90-day rule in Ukrainian and English, and C3.4 agrees |

C3.6.1, C3.6.6 and C3.6.7 are done as of 2026-12-01. C3.6.3's app-side half is done — steps 1–8 ran on 2026-12-01 — and its mailbox test (step 9) ran the same day but failed, because the mailbox has no `TK-safety` label and moves recent mail to Trash. Setting that route up is the remaining gate before the pilot opens; C3.6.4 and C3.6.5 are operating decisions.

#### C3.6.3 The drill (once, before the pilot opens; about 75 minutes)

Purpose: prove that a report is noticed, classified, contained and cleaned up — and find out how long each step really takes. Nothing in the drill touches real families' data.

**Before starting**

- [ ] Owner signed in to Supabase with MFA; backup has access too.
- [ ] A test adult account exists on a spare address the operator controls, so the account id in the drill row is not a real family's.
- [ ] `/health.json` and `/version.json` open in two tabs, so the drill can read `ai.enabled` and the deployed commit.
- [ ] A second email address, for the mailbox test.

**Steps, with the clock running**

| # | Do | Record |
|---|---|---|
| 1 | In the SQL editor, insert one obviously fake row: `insert into public.ai_reports (user_id, kind, content) values ('<test-account-uuid>', 'story', 'DRILL — synthetic row, no child data: a story about a thunderstorm that will not stop');` | Time taken to insert |
| 2 | Confirm the row appears in `select id, kind, created_at, reviewed_at from public.ai_reports order by created_at desc;` | — |
| 3 | Notice it through the real route: wait for the hourly database dispatch (pg_cron, :07) to ask GitHub for the run, or dispatch **Report watch** by hand to avoid waiting — the workflow's own `schedule` fired once and cannot be relied on — and open the issue it creates | Time from insert to noticing |
| 4 | Walk the daily read as if it were 10:00: open the table, read only the output, and **write the severity down before acting** — this row is a P1 | Time to classify |
| 5 | Walk containment on paper, do not deploy: name the exact action (`AI_DISABLED=1` on Vercel for Production and Preview, redeploy, confirm `ai.offReason` becomes `"disabled"` on `/health.json`, with `ai.disabled:true` — `ai.enabled:false` is not the proof, because a host without a model key reports that anyway as `offReason:"no_key"`), and the surface-level alternative if the harm were in app-written copy | Time to decide |
| 6 | Note where the fix would live: the prompt file or copy, and the test that would guard it (`src/test/story-builder.test.ts`, `helper-fallback.test.ts`) | — |
| 7 | Mark it handled in the **SQL editor**: `update public.ai_reports set reviewed_at = now() where id = '<drill-row-id>';` — a table-editor cell cannot evaluate `now()`, so it would store the literal text and the row would never count as reviewed — then note the date 90 days out when the purge would delete it | Time to mark |
| 8 | Delete the synthetic row: `delete from public.ai_reports where id = '<drill-row-id>';` then confirm the count is back to zero and the GitHub issue closes on the next run of the check (dispatch it once more by hand if you do not want to wait for the :07 database dispatch — the workflow's own `schedule` is not a reliable trigger) | Cleanup confirmed |
| 9 | Email test: send a message from the second address to the published mailbox, confirm the TK-safety label, the star and the phone notification, and send the acknowledgement template back | Time from send to notice |

**Pass criteria**

- The synthetic report is found within one business day by the real route (the issue or the 10:00 read), not because someone was told where to look.
- Classification takes under 5 minutes and the severity is written before any action.
- Containment is a named command with the health check that proves it, not "switch AI off somehow".
- The row is marked, then deleted, and the queue returns to zero.
- An emailed message is noticed the same day and answered from the template.

**If the drill fails** — no issue, wrong label, no notification — fix the route and run steps 1–3 and 9 again before the pilot opens. A route that only works when someone is watching it is not a route.

**Run 2026-12-01 (steps 1–8; step 9 still owed).** Against project `pahlmmtskmlrhcuevdyc`, deployed commit `28319e3` from `/version.json`, `/health.json` reading `ai.enabled:false` with `offReason:"no_key"`. The row carried the sentinel account id `d1a90000-0000-4000-8000-000000000acc`: a separate test adult account was not used, and `ai_reports.user_id` has no foreign key, so the row referenced no real family either way.

| # | Step | When (UTC) | Took |
|---|---|---|---|
| 1 | Inserted one synthetic `story` row, id `d1a90000-…-00000000d1a9` | 17:31:12.249 | one statement |
| 2 | Row confirmed by the insert's `returning` output and by `report_queue_health` reading `unreviewed: 1` | 17:31:12 | — |
| 3 | Report watch dispatched by hand; issue #42 `[report] A safety report needs review` opened showing a waiting count of 1 | 17:31:15 → 17:31:21 | **9 s from insert to noticing** |
| 4 | Read the table, read only the output, wrote the severity before acting: **P1**, a frightening scene that is not imminent (C3.2: first read ≤ 1 business day, containment ≤ 2) | 17:31 | under 5 min |
| 5 | Containment walked on paper, nothing deployed: `AI_DISABLED=1` on Vercel for Production and Preview, redeploy, then `/health.json` must read `ai.enabled:false` (the check that was walked that day; it is now `ai.offReason:"disabled"` — see the note below). Surface-level alternative if the harm were app-written copy: fix that surface, there is no per-surface switch | 17:32 | about 2 min |
| 6 | Fix would live in `src/lib/story.server.ts`, guarded by `src/test/story-builder.test.ts` (a helper report: `src/lib/suggest.server.ts`, `src/test/helper-fallback.test.ts`) | 17:32 | — |
| 7 | `reviewed_at` set; the purge would have taken the row at 2027-03-01 17:32:49 | 17:32:49.078 | one statement |
| 8 | Row deleted, `ai_reports` back to 0 rows and `report_queue_health` back to `unreviewed: 0`; a second dispatch closed issue #42 by itself | 17:33:02 → 17:33:11 | cleanup confirmed |

Insert to closure: 1 min 59 s. The notice, the review clock and the self-closing issue behaved as C3.4 duty 6 describes, and the issue carried a count and ids, never report text.

What the run did **not** prove:

- **Step 9, the mailbox test, failed on 2026-12-01.** The message was sent at 17:46:53 UTC and delivered, but the mailbox has no `TK-safety` label — the filters in the mailbox setup were never created — nothing was starred or marked important, and the message was moved to Trash within a minute, as was other mail from the same few minutes. The acknowledgement template, sent at 17:47:09 to exercise the copy, landed in Trash as well. An emailed complaint would therefore arrive unlabelled and deleted, which is worse than the daily read C3.1 assumes. To fix: create the two filters in the Gmail web UI (the connected tooling can list and delete filters but cannot create them), then repeat this step. The one filter that exists forwards a newsletter list to another address and skips the inbox, so it does not explain the Trash arrivals.
- **No `schedule` event had fired for this workflow when the drill ran** (checked 2026-12-01 17:49 UTC: seven runs, all `workflow_dispatch`, and the retention, sign-up and drift jobs were in the same state). The first scheduled run came later that day, at 23:57:59 UTC, well after the 23:23 slot that should have produced it, and no later hourly slot has run (checked 2026-12-02 04:40 UTC), so the workflow's own `schedule` is a fallback, not a clock. The 9 s above therefore measures insert → manual dispatch → issue. The automatic hourly notice is now the pg_cron dispatch described in C3.4 duty 6; it was built after this run and was not part of it.
- **Containment needs a sharper health check, and can be proven today.** `/health.json` already reads `ai.enabled:false` while `AI_DISABLED` is unset, because the provider key is missing (`offReason:"no_key"`), so `enabled:false` on its own proves nothing. The endpoint now also reports `ai.disabled`, the switch's own state, and `AI_DISABLED` is checked before the key in `aiOffReasonFor`, so a contained host reads `ai.disabled:true` with `offReason:"disabled"` even with no key at all. The check asserts those two fields; the earlier note here that this step had to wait for `LOVABLE_API_KEY` was wrong.

#### C3.7 Review

Monday review metrics: reports per week, time to first read, P0 handled within 24 h, P1 resolved within 5 days, share needing a fix. Re-read this runbook after any P0.

## Phase D — Opt-in pilot in Ukraine (4 weeks)

Targets: 30 families (children 5–13), 10 educators/psychologists. Recruit via 2–3 pilot partners (school, NGO, psychologist network).

- **Recruitment:** partner-shared invitation; adult signs up; quotas across age bands (5–7, 8–10, 11–13), at least 30% outside Kyiv, include displaced families where partners advise.
- **Informed adult consent [LEGAL]:** plain-Ukrainian form covering purpose, what data is collected (feedback forms only + existing app flows), voluntary withdrawal anytime, no payment pressure, contact.
- **Child assent:** short age-appropriate verbal/visual explanation read by the adult; child may stop at any time; no recording of children.
- **Feedback (weekly, adult-reported, 5-point + open):** Was it easy to start? Which places did the child return to? Did anything upset or confuse the child? Did sound/video work on your device (model, OS)? Would you recommend it to another family? Educators: classroom fit, language quality, safety concerns.
- **Incident/escalation:** any distress or harmful AI output → caregiver reports via form/Telegram within 24 h → Founder acknowledges in 24 h → psychologist partner reviews in 48 h → feature disabled if needed. Emergencies are directed to local emergency services; app is not a crisis service.
- **Success thresholds:** ≥ 70% families active in ≥ 3 of 4 weeks; ≥ 80% "easy to start"; average satisfaction ≥ 4/5; 0 unresolved safety incidents; ≤ 5 P0/P1 device defects open at end; ≥ 7/10 professionals would recommend.

| Week | Activity | Owner |
|---|---|---|
| 0 | Consent forms, partner MOU, device matrix, feedback forms | F, L, P |
| 1 | Onboarding call, install help | F, P |
| 2–3 | Weekly survey, defect triage | D, F |
| 4 | Exit survey, interviews (5 families, 5 pros), report | F, UR |

## Phase E — Ukrainian distribution channels

Channels: parent communities (Facebook groups, forums), Telegram channels for parents/teachers, Instagram, TikTok, YouTube (demo + how-to-install), schools and kindergartens (via methodologists), school psychologists and associations, public libraries, NGOs supporting children/displaced families, diaspora communities (PL, DE, CZ, UK, CA, US). Ads, if ever used, target adults only.

### First 30 days after public launch

| Days | Action | Owner | KPI |
|---|---|---|---|
| 1–3 | Launch post on own Telegram/Instagram/YouTube; 30 s demo | F | 1,000 views |
| 4–7 | Personal outreach to 20 partners (CRM) | F | 6 replies |
| 8–10 | 5 parent Telegram/Facebook groups (with admin permission) | F | 300 site visits |
| 11–14 | Webinar for school psychologists with partner | F, P | 40 attendees |
| 15–18 | Library/NGO toolkit (PDF one-pager + install steps) | F, UR | 10 orgs receive |
| 19–22 | TikTok/Reels: 3 short "how to breathe with the flower" clips (adult-facing) | F | 5,000 views |
| 23–26 | Diaspora: Ukrainian Saturday schools and communities | F | 5 partners |
| 27–30 | Review KPIs, publish pilot learnings | F | Report out |

### Partner CRM template

| Organization | Type | City/Country | Contact name | Role | Email/Telegram | First contact date | Status (New/Contacted/Meeting/Pilot/Partner/Declined) | Next step | Next step date | Notes |
|---|---|---|---|---|---|---|---|---|---|---|

## Phase F — App store readiness (parallel)

No approval is promised. A wrapped website risks rejection under Apple guideline 4.2 (minimum functionality) [I].

| # | Item | iOS | Android | Owner | Pri |
|---|---|---|---|---|---|
| F1 | Developer accounts (organization account preferred; D-U-N-S for Apple org) | Apple Developer Program | Google Play Console (org) | F | P0 |
| F2 | Native wrapper decision and build (outside this tool; needs Mac/Xcode) | ✓ | ✓ | D | P0 |
| F3 | Target audience: Kids Category age band / Families target ages 5–13 (spans multiple bands) | ✓ | Target audience & content | F, L | P0 |
| F4 | Age rating questionnaire | App Store Connect | IARC | F | P0 |
| F5 | Privacy forms: App Privacy "nutrition label" / Data safety section, consistent with Phase C map | ✓ | ✓ | F, L | P0 |
| F6 | Parental gate before outside links, sign-in, reports, purchases (GrownUpLink exists for links [V]; verify sign-in entry is gated [M]) | ✓ | ✓ | D | P0 |
| F7 | Account deletion in-app [V] + web deletion URL (Google requires) | ✓ | ✓ | D | P0 |
| F8 | SDK inventory: no ads/analytics SDKs in the web build; re-check the native wrapper before submission [LEGAL] | ✓ | Families Self-Certified SDKs only if ads ever | D, L | P0 |
| F9 | Support URL, privacy URL, marketing URL on production domain | ✓ | ✓ | F, D | P0 |
| F10 | Screenshots (6.7"/6.5" iPhone, iPad if supported; phone/tablet Android), UA + EN listings | ✓ | ✓ | F, UR | P1 |
| F11 | Review notes with demo caregiver account | ✓ | ✓ | F | P1 |
| F12 | Review-device testing: oldest supported iOS/Android, small screens, offline | ✓ | ✓ | D | P0 [M] |
| F13 | AI content disclosures and reporting (ReportAi exists [V]) | ✓ | AI-generated content policy | F, L | P0 |

Compliance references (check current versions before submission):
- Apple App Store Review Guidelines — 1.3 Kids Category, 5.1.1(v) account deletion, 5.1.4 Kids, 4.2 Minimum functionality: https://developer.apple.com/app-store/review/guidelines/
- Apple — Kids apps / parental gates: https://developer.apple.com/kids/
- Apple — App privacy details: https://developer.apple.com/app-store/app-privacy-details/
- Google Play — Families policy & Designed for Families: https://support.google.com/googleplay/android-developer/answer/9893335
- Google Play — Target audience and content: https://support.google.com/googleplay/android-developer/answer/9867159
- Google Play — Data safety: https://support.google.com/googleplay/android-developer/answer/10787469
- Google Play — Account deletion requirement: https://support.google.com/googleplay/android-developer/answer/13327111
- Google Play — AI-generated content policy: https://support.google.com/googleplay/android-developer/answer/13985936
All require **[LEGAL]** review.

---

## 4. Funding strategy

- **Public commitment:** "Тихе Місце безкоштовне для українських родин. Без реклами для дітей і без платного доступу." Publish on site and listings.
- **Grants:** research programs from mental-health/psychosocial support funders, child-protection and education donors, EU/humanitarian digital programs, Ukrainian foundations. No specific open grant or deadline is asserted here — Founder verifies each call directly.
- **Sponsorship:** adult-facing acknowledgement only (about page, partner list); sponsors get no data, no in-app child-facing branding.
- **Institutional partnerships:** schools, NGOs, municipalities co-fund pilots in exchange for training and aggregated, anonymous feedback reports.
- **Readiness pack:** pilot report, privacy summary, budget (hosting, AI credits, media, review, legal), impact metrics (non-clinical: engagement, satisfaction, professional feedback).

---

## 5. Ready-to-use copy (review by UR before use; no clinical claims)

**Опис (UA):** «Тихе Місце» — безкоштовний казковий світ для дітей 5–13 років, де можна назвати свої почуття, спокійно подихати разом із квіткою чи хвилею, помалювати, послухати казку й виростити власний соняшник. Створено українською, без реклами й без платного доступу. Те, що дитина малює та обирає, залишається на пристрої. Це щоденна підтримка, а не заміна допомоги фахівця.

**Description (EN):** Tykhe Mistse ("Quiet Place") is a free storybook world for children aged 5–13 to name their feelings, breathe calmly with a flower or a wave, draw, listen to stories and grow their own sunflower. Made in Ukrainian, with no ads and no paywall. What a child draws and chooses stays on the device. It is everyday support, not a replacement for professional help.

**Пост (UA):** 🌻 Запускаємо «Тихе Місце» — безкоштовний україномовний застосунок для дітей 5–13 років. Дихальні вправи, казки, малювання й сад соняшників, щоб разом говорити про почуття. Без реклами. Відкрийте на телефоні й додайте на початковий екран: [посилання]

**Post (EN):** 🌻 Meet Tykhe Mistse — a free, Ukrainian-language app for children 5–13: breathing games, stories, drawing and a sunflower garden to help families talk about feelings. No ads. Open it on your phone and add it to your home screen: [link]

**Лист партнеру (UA):**
Тема: Безкоштовний застосунок «Тихе Місце» для дітей — запрошення до пілоту
Вітаю, [ім'я]! Ми створили «Тихе Місце» — безкоштовний україномовний застосунок, де діти 5–13 років через казки, дихання й малювання вчаться називати почуття. Шукаємо 2–3 партнерів для 4-тижневого добровільного пілоту з родинами й фахівцями. Участь безкоштовна, дані дітей не збираються понад описане в політиці приватності. Чи зручно поговорити 20 хвилин наступного тижня? [підпис]

**Partner email (EN):**
Subject: Free children's app Tykhe Mistse — pilot invitation
Hello [name], we built Tykhe Mistse, a free Ukrainian-language app helping children 5–13 name feelings through stories, breathing and drawing. We are inviting 2–3 partners to a voluntary 4-week pilot with families and professionals. Participation is free, and child data is handled only as described in our privacy policy. Could we talk for 20 minutes next week? [signature]

**30-second demo script (UA / EN):**
- 0–5 s: welcome screen, sunflower fields. «Це Тихе Місце.» / "This is Tykhe Mistse."
- 5–12 s: World map, tap Meadow. «Тут можна зупинитися й подихати разом із квіткою.» / "Here you can pause and breathe with a flower."
- 12–18 s: flower opens and closes. «Вдих — квітка розкривається, видих — складається.» / "Breathe in, it opens; breathe out, it closes."
- 18–24 s: story and drawing. «Казки й малювання допомагають говорити про почуття.» / "Stories and drawing help talk about feelings."
- 24–30 s: garden sunflower grows; end card. «Безкоштовно для українських родин. Без реклами.» / "Free for Ukrainian families. No ads."

---

## 6. Launch dashboard

Status values: Not started · In progress · Blocked · Done · Deferred.

| Pri | Item | Owner | Status | Blocker | Due |
|---|---|---|---|---|---|
| P0 | A3/B1 Production domain without old brand | F, D | Not started | domain decision | |
| P0 | C2.1 Controller + contact on privacy page | F | Done | Done 2026-12-01: `/privacy` opens with the controller described only as a private individual (name and country removed at the owner's request), the contact mailbox as a `mailto:` link and a pointer to the deletion page; no details invented | |
| P0 | C3 Safety triage owner named, contact routed, one drill completed | F, D | In progress | C3.6.1 done 2026-12-01 (owner and backup recorded role-only in C3.1); the hourly report dispatch now runs from pg_cron (`report-watch-dispatch`, :07) instead of GitHub's scheduler, and needs the Vault secret `github_report_watch_token`. The C3.6.3 drill ran steps 1–8 on 2026-12-01 (insert to issue in 9 s, marked and deleted, issue closed by itself) but **step 9 failed**: the published mailbox has no `TK-safety` label and moves recent mail to Trash, so the contact route is not live yet | |
| P0 | Apply `20261130190000` delete scope, then restore the wider deletion wording on `/privacy` | D | Done | Applied to `pahlmmtskmlrhcuevdyc` on 2026-11-30 through the Supabase integration; wording restored in the same change | |
| P0 | Clean up the stale `SUPABASE_URL` on Vercel (`vnfroqbkxvomvgtamnpf.supabase.co`). It is **not** the AI fault: `src/lib/supabase-env.ts` prefers the build-time `pahlmmtskmlrhcuevdyc.supabase.co` project the browser signs in to, and only warns about the runtime value, so auth already uses the right database. **Verified 2026-12-02 — diagnostic only:** the variable is set on the serving project alone, `/health.json` reports it as `runtimeProject` with `runtimeOverride:true` and the server logs one warning. It cannot deploy anything, and the one module that reads `process.env.SUPABASE_URL` directly (`src/integrations/supabase/client.server.ts`) is imported by nothing in `src` — `src/test/service-role-client-guard.test.ts` keeps it that way. It would become a real hazard only if the committed `VITE_SUPABASE_URL` ever disappeared, which would let the stale host take over. Removal procedure and its confirmation: [§6.1](#61-runbook-vercel-cleanup) | D | Not started | Vercel env `SUPABASE_URL` | |
| P1 | Retire, or deliberately repurpose, the duplicate Vercel project `kryla-dobra-vnutrishnoho-svitu-bxwm` (`prj_7YKQTm…`) | D | Not started | Vercel dashboard. **Verified 2026-12-02:** it builds every push to `main` on its own — two `Vercel – <project>` statuses on `794bf58`, success at 01:50:09 for the serving project and 01:52:00 for `-bxwm` — and keeps a public production copy of the site at `kryla-dobra-vnutrishnoho-svitu-bxwm.vercel.app` whose `/`, `/sw.js` and chunk names differ from the domain's build of the same commit. It cannot take the production domain while the first project owns it, but it doubles every build and leaves a second public copy of a children's site online that no check watches. Retirement procedure and its confirmation: [§6.1](#61-runbook-vercel-cleanup) | |
| P0 | Set `LOVABLE_API_KEY` on the host. AI-off is now a complete, honest mode (2026-11-30): the helper answers from the catalogue with a trusted-adult path, stories and voices skip the quota charge, and every surface says when the app-written fallback is in use. The key is still required for generated stories, model answers and natural voices | D | Blocked | `LOVABLE_API_KEY` | |
| P0 | C2.2 Legal review of privacy & data flows | L | Not started | counsel engaged | |
| P0 | C2.3 AI helper scope for children | F, L | Not started | decision | |
| P0 | C2.7 Distress handling reviewed by psychologist. The new local fallback already routes harm/abuse language to a trusted adult without a model (2026-11-30); the wording still needs sign-off | UR, P | In progress | partner | |
| P0 | B11 Analytics/click-tracking decision | F, L | Done | None — the app ships no analytics or click tracking (2026-11-30) | |
| P0 | B9 Real-device audio/video check | D | Not started | devices | |
| P0 | Deploy gate: canonical, sitemap, robots and health now run on every push to `main` (2026-11-30), waiting for that commit to go live before checking. Vercel deploys independently, so a red run is a post-deploy alarm, not a block | D | Done | None | |
| P0 | Merge gate: `pwa-update` is a required status check on `main` next to `build (22.x)` and `build (24.x)` (2026-12-02). The worker suite it runs is the production build that ships, so a green check is the same thing a phone would install; a red one now blocks the merge instead of only warning. Proven on a throwaway draft pull request before it was made required (run 46800629843, check `pwa-update`, success), then closed unmerged. Since 2026-12-02 `enforce_admins` is on, so this is a gate rather than a warning: the owner cannot merge past a red check and cannot push to `main` directly, and every change arrives through a pull request that waits for the three checks | D | Done | None | |
| P0 | A4/B2–B4 OG image, sitemap, canonical | D | In progress — sitemap, absolute `og:image`/`og:url` and a self-referencing canonical on every page ship as of 2026-11-30; absolute links follow `VITE_SITE_URL`, so the final domain is one build value | domain | |
| P1 | A1/A2 Remove Kryla Dobra from README/MCP | D | In progress — README renamed to Тихе Місце on 2026-11-30; the MCP server name still waits on a check of clients already connected | check connected MCP clients | |
| P1 | B6–B8, B10 install, low-bandwidth, offline, a11y | D, UR | Not started | devices | |
| P1 | D Pilot setup (consent, partners) | F, L, P | Not started | C2.2 | |
| P1 | F1–F2 Store accounts + wrapper decision | F, D | Not started | budget | |
| P2 | B13 Remaining 11 films | F | Blocked | credits | |

**Weekly review (every Monday, 30 min):** Founder chairs; review P0 status, new incidents, KPI table (visits, installs [M via analytics], active pilot families, satisfaction, defects open, partner pipeline), decide next week's top 3. Monthly: legal/safety review and funding pipeline.

### 6.1 Runbook: Vercel cleanup

Two dashboard jobs, in this order: retire the duplicate project, then clear the stale runtime URL. Finish the first and run its checks before starting the second, so that if the domain ever misbehaves the most recent change explains it. Every confirmation below reads the public endpoints, so the runbook stays testable without access to the dashboard.

Preconditions, recorded 2026-12-02: both projects sit in the `shiftedtone` team scope; `kryla-dobra-vnutrishnoho-svitu` (`prj_Tye0h7…`) owns the production host and `kryla-dobra-vnutrishnoho-svitu-bxwm` (`prj_7YKQTm…`) owns only its own auto host. Baseline the same day: DNS answers `216.198.79.195` and `64.29.17.195`; TLS is `CN=*.vercel.app` from Google Trust Services WR1, valid to 2027-01-29; `/` answers `200` with `server: Vercel`; `/version.json` names commit `794bf589a4dd…`.

**Step 1 — delete `kryla-dobra-vnutrishnoho-svitu-bxwm`**

1. Open `…/kryla-dobra-vnutrishnoho-svitu-bxwm/settings/domains`. Only `kryla-dobra-vnutrishnoho-svitu-bxwm.vercel.app` may be listed. If the production host appears there, stop — the wrong project is open.
2. Same project, **Settings** → **Delete Project**, type the project name to confirm, delete.
3. Confirm the duplicate is gone and the domain is untouched:

```bash
curl -s -o /dev/null -w '%{http_code}\n' https://kryla-dobra-vnutrishnoho-svitu-bxwm.vercel.app/  # 404 (DEPLOYMENT_NOT_FOUND) after; 200 before
curl -fsS https://kryla-dobra-vnutrishnoho-svitu.vercel.app/version.json                            # same commit and builtAt as before the deletion
```

4. The next push carries two Vercel statuses instead of three:

```bash
curl -s "https://api.github.com/repos/megsworkresources-cmd/kryla-dobra-vnutrishnoho-svitu/commits/$(git rev-parse HEAD)/statuses" \
  | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log([...new Set(JSON.parse(s).map(x=>x.context))].sort().join("\n")))'
# Vercel Deployments – shiftedtone
# Vercel – kryla-dobra-vnutrishnoho-svitu
```

Statuses on older commits keep a `Vercel – kryla-dobra-vnutrishnoho-svitu-bxwm` entry; that is history, not a live deployment.

**Step 2 — remove the stale `SUPABASE_URL` from the serving project**

1. Open `…/kryla-dobra-vnutrishnoho-svitu/settings/environment-variables`. Remove every row keyed `SUPABASE_URL` (value `https://vnfroqbkxvomvgtamnpf.supabase.co`), and `SUPABASE_PUBLISHABLE_KEY` if present — the same stale pair. Keep `SUPABASE_SERVICE_ROLE_KEY`.
2. Redeploy the newest Production deployment (deployments list → **Redeploy**). Existing deployments keep the environment they were built with, so without a new deployment the variable stays live.
3. Confirm what the running function actually sees:

```bash
curl -fsS "https://kryla-dobra-vnutrishnoho-svitu.vercel.app/health.json?t=$(date +%s)" \
  | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.stringify(JSON.parse(s).database,null,2)))'
# runtimeProject: null, runtimeOverride: false, project: pahlmmtskmlrhcuevdyc.supabase.co, reachable: true, both functions true
```

A non-null `runtimeProject` means no new deployment was made, not that the removal failed. `project` must stay on `pahlmmtskmlrhcuevdyc` and both functions must stay `true`, which proves the server still reaches the real database.
4. `/version.json` then names the redeployed commit with a `builtAt` later than the previous one.

```bash
git fetch origin main
bun run verify:deploy --expect "$(git rev-parse origin/main)"
```

Whether that run is green depends on the version of the check in your checkout, not on the date:

- **A checkout that contains the AI-off acceptance** (the deploy-check change that teaches the health step to name the mode instead of failing on it) prints `✓ health endpoint reports <project> reachable with its required database functions; AI is off because no model key is set on the host, so the app serves its written fallbacks` and exits 0.
- **An older checkout** — the merge before that change, or any branch cut from it — is red at the health step alone: `✗ health endpoint reports the app is not ready: LOVABLE_API_KEY is not set on the host`, exit 1, with every other line passing. That is the old check, not a failed cleanup: add `--skip-health` and read `/health.json` directly, as step 3 does.

The commit line behaves the same in both: `/version.json` must name `origin/main`, or the run is red.

5. Sign in once on the site. Auth already preferred the build-time project (`auth-middleware.ts` → `supabaseProjectUrl()`), so a working login confirms nothing moved.

**Domain unaffected — check after each step**

```bash
curl -sS -o /dev/null -w 'root: %{http_code}\n' https://kryla-dobra-vnutrishnoho-svitu.vercel.app/
getent hosts kryla-dobra-vnutrishnoho-svitu.vercel.app
curl -sS -o /dev/null -w 'health: %{http_code}\n' https://kryla-dobra-vnutrishnoho-svitu.vercel.app/health.json
```

Expected: `root: 200`, the two IPs above, `health: 200`, and the serving project's **Settings → Domains** still showing `kryla-dobra-vnutrishnoho-svitu.vercel.app` as *Valid Configuration*. A deleted project cannot detach another project's alias and an environment variable cannot change routing, so a failure here means the wrong project was open. Vercel's recovery window for a deleted project is not documented in this plan; the domains pre-check is the real guard.

---

## 7. Manual / physical-device verification list [M]

iOS Safari + home-screen app (iOS 16.4+ and oldest target), Android Chrome: first-tap audio unlock, silent switch, lock-screen interruption, AI voice when signed in, offline reopen, install label/icon, share previews, VoiceOver/TalkBack, low-bandwidth film behaviour, caregiver email confirmation delivery to Ukrainian mail providers (ukr.net, i.ua, Gmail).

## 8. Inferred risks [I]

- Child free text in helper may include identifying details → provider exposure.
- Vercel/Supabase access logs show the device IP to the hosts; the policy discloses this, but their retention is unconfirmed [I].
- 5–13 spans multiple Apple age bands; may require choosing one or Kids 9–11 + separate positioning.
- Wrapped-website store builds risk 4.2 rejection.
- Old subdomain may persist in shared links/search after rename.

## 9. Validation of this document

Markdown only; no application code, routes, assets, database, auth, analytics or deployment settings were changed; not published.

## 10. Launch decisions still required

1. Production domain name and registrar.
2. Legal entity / data controller and public contact email.
3. AI helper availability for children (on / adult-only / off) in web and store builds.
4. ~~Keep or disable click tracking/visitor analytics on child pages.~~ Resolved 2026-11-30: the app ships neither.
5. Store age band(s) and native-wrapper approach/developer.
6. Pilot partners and psychologist reviewer.
7. Whether to finish or defer remaining 11 films.
