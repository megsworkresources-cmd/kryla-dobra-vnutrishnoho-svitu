/**
 * The build a phone downloads, not a fixture.
 *
 * `service-worker-update.spec.ts` proves the upgrade path against two generated fixtures.
 * This one asks the other question: does the app that actually ships install its own
 * worker, hand over control, and reopen a page with the network switched off?
 *
 * It runs against a complete production build (`bun run build:pwa-test`) served by its own
 * Nitro node server, so the worker, its Workbox runtime and its precache list are the ones
 * a local production build actually answers with. `finalizePwa()` generates that worker
 * before Nitro snapshots the public directory, and its build guard refuses a bundle that
 * recorded an older one.
 */
import { expect, test } from "@playwright/test";

test("the production build installs its worker, controls the page and reopens it offline", async ({
  page,
  context,
  baseURL,
}) => {
  await page.goto("/");
  await expect(page).toHaveTitle(/^Тихе Місце/);

  // The app registers the deployed worker on mount; nothing in the test registers it.
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, {
    timeout: 30_000,
  });
  const shipped = new URL("/sw.js", baseURL).href;
  // Being controlled and finishing activation are two moments, not one: the controller can
  // already be the shipped worker while it is still `activating`, so poll for the state
  // instead of reading it once.
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          const registration = await navigator.serviceWorker.getRegistration();
          return registration?.active?.state ?? null;
        }),
      { timeout: 30_000 },
    )
    .toBe("activated");
  const worker = await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    return {
      script: registration?.active?.scriptURL ?? null,
      controller: navigator.serviceWorker.controller?.scriptURL ?? null,
    };
  });
  expect(worker).toEqual({ script: shipped, controller: shipped });

  // That worker precached this build's own assets and the offline page.
  const precache = await page.evaluate(async () => {
    const name = (await caches.keys()).find((key) => key.includes("precache"));
    if (!name) return null;
    const urls = (await (await caches.open(name)).keys()).map((request) => {
      return new URL(request.url).pathname;
    });
    return {
      offline: urls.includes("/offline.html"),
      script: urls.some((url) => /^\/assets\/.+\.js$/.test(url)),
      styles: urls.some((url) => /^\/assets\/.+\.css$/.test(url)),
    };
  });
  expect(precache).not.toBeNull();
  expect(precache).toMatchObject({ offline: true, script: true, styles: true });

  // A navigation made while controlled is kept as HTML for offline use.
  await page.goto("/story");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Казка для мене");
  await expect
    .poll(() =>
      page.evaluate(async () => {
        if (!(await caches.has("pages"))) return [];
        const keys = await (await caches.open("pages")).keys();
        return keys.map((request) => new URL(request.url).pathname);
      }),
    )
    .toContain("/story");

  // With no network at all, a new tab reopens the cached page instead of the browser error.
  await context.setOffline(true);
  const offline = await context.newPage();
  const response = await offline.goto("/story");
  expect(await offline.evaluate(() => navigator.onLine)).toBe(false);
  expect(response?.status()).toBe(200);
  await expect(offline.getByRole("heading", { level: 1 })).toHaveText("Казка для мене");
  // Step 1 of the real page, so this is the cached document and not /offline.html.
  await expect(offline.getByText("1. Хто буде героєм?")).toBeVisible();
  expect(await offline.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
});
