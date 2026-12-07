import { defineConfig } from "@playwright/test";

/**
 * The offline worker, in a real browser, three ways: its update path against two generated
 * fixtures, the shipped app against a complete production build, and the preview build's
 * kill switch against the origin it retires.
 *
 * Kept apart from playwright.config.ts on purpose: the film suite runs WebKit against a
 * dev server or the deployed site, where `src/lib/pwa-register.ts` deliberately refuses to
 * register a worker, so neither an update nor an offline reopen can happen there. The
 * fixture test serves its own builds; the production smoke test needs the app server, so
 * `webServer` below builds and serves one for the whole run.
 *
 *   bunx playwright install chromium
 *   bun run test:pwa
 */
export default defineConfig({
  testDir: "./e2e/pwa",
  timeout: 90_000,
  expect: { timeout: 20_000 },
  // One origin, one worker, one upgrade at a time; parallel tests would share the server.
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env["CI"]),
  retries: process.env["CI"] ? 1 : 0,
  reporter: process.env["CI"] ? [["github"], ["list"]] : "list",
  use: {
    browserName: "chromium",
    trace: "retain-on-failure",
    // Only the production smoke test uses this origin; the fixture test binds its own port.
    baseURL: "http://127.0.0.1:4173",
  },
  webServer: {
    // The real production server for a real build: nothing stands in for /sw.js.
    command: "bun run build:pwa-test && node .output/server/index.mjs",
    env: { PORT: "4173", HOST: "127.0.0.1" },
    url: "http://127.0.0.1:4173",
    // Never reuse one: an older server would answer with an older build's worker.
    reuseExistingServer: false,
    timeout: 300_000,
  },
});
