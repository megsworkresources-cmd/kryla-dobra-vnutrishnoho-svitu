import { defineConfig } from "@playwright/test";

/**
 * The offline worker's update path, in a real browser.
 *
 * Kept apart from playwright.config.ts on purpose: the film suite runs WebKit against a
 * dev server or the deployed site, where `src/lib/pwa-register.ts` deliberately refuses to
 * register a worker, so an update can never happen there. This suite serves its own two
 * builds on a fixture origin and needs no app server at all.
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
  },
});
