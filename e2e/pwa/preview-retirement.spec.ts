/**
 * The worker a preview deployment serves, in a real browser.
 *
 * `service-worker-update.spec.ts` proves that a new build replaces the worker an earlier
 * one installed. This one covers the origin that keeps the worker the app no longer wants:
 * a preview build that once registered a worker stays pinned to that build — reloads are
 * answered from its cache, the cached page registers again — until someone clears the site
 * by hand. Preview builds answer `/sw.js` with `previewKillSwitchWorker()` instead, so the
 * next visit retires the registration and every cache on its own.
 *
 * The fixture origin serves the old worker, then the new document, then the kill switch, in
 * the order a real preview sees them, and the test drives the shipped worker source rather
 * than a copy of it.
 */
import { createServer, type Server } from "node:http";
import { expect, test, type Page } from "@playwright/test";
import { previewKillSwitchWorker } from "../../scripts/pwa-preview-worker";

// The worker an earlier preview build left on the origin: it pins one page and answers
// every navigation with it, which is what keeps a stale preview looking current.
const OLD_WORKER = `const CACHE = "preview-old-build";
self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(["/pinned.html"])));
});
self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});
self.addEventListener("fetch", (event) => {
  if (event.request.mode === "navigate") {
    event.respondWith(caches.match("/pinned.html").then((hit) => hit || fetch(event.request)));
  }
});
`;

/** A deployment as the server serves it: `seed` is the build that pinned the page. */
type Phase = "seed" | "deployed" | "retired";

function markup(marker: string, registers: boolean): string {
  const register = 'navigator.serviceWorker.register("/sw.js", { scope: "/" })';
  return `<!doctype html>
<html lang="uk">
  <head><meta charset="utf-8" /><title>${marker}</title></head>
  <body>
    <h1 id="marker">${marker}</h1>
    <script>
      // A deployed preview refuses to register; the flag replays one that does anyway.
      ${registers ? `${register}.catch(() => undefined);` : "// no worker on this host"}
    </script>
  </body>
</html>`;
}

let server: Server;
let origin = "";
let phase: Phase = "seed";
let deployedRegisters = false;
// Every document the server itself sends, so a reload loop would show up as a count.
let documents = 0;

test.beforeAll(async () => {
  server = createServer((request, response) => {
    const pathname = (request.url ?? "/").split("?")[0] ?? "/";
    const type = pathname === "/sw.js" ? "text/javascript" : "text/html";
    if (pathname === "/sw.js") {
      // The deployment's worker: the old one until the kill switch replaces it.
      response.writeHead(200, { "content-type": type, "cache-control": "no-store" });
      response.end(phase === "retired" ? previewKillSwitchWorker() : OLD_WORKER);
      return;
    }
    // The page the old worker pinned, and the one it keeps serving after the next deploy.
    if (pathname === "/pinned.html") {
      response.writeHead(200, { "content-type": type });
      response.end(markup("OLD BUILD", true));
      return;
    }
    documents += 1;
    response.writeHead(200, { "content-type": type, "cache-control": "no-store" });
    response.end(
      markup(phase === "seed" ? "OLD BUILD" : "NEW BUILD", phase === "seed" || deployedRegisters),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("fixture server did not bind");
  origin = `http://127.0.0.1:${address.port}`;
});

test.afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

test.beforeEach(() => {
  phase = "seed";
  deployedRegisters = false;
  documents = 0;
});

/**
 * Waits until the visitor's browser shows the new build with no registration and no cache
 * left, and reports whether the page is still controlled. The kill switch navigates the
 * page it runs in, which destroys the execution context mid-read, so a failed read is
 * retried.
 */
async function retired(page: Page): Promise<boolean> {
  await expect
    .poll(
      async () => {
        try {
          return await page.evaluate(async () => ({
            marker: document.getElementById("marker")?.textContent ?? null,
            registrations: (await navigator.serviceWorker.getRegistrations()).length,
            caches: (await caches.keys()).length,
          }));
        } catch {
          return null;
        }
      },
      { timeout: 45_000, intervals: [250, 500, 1000] },
    )
    .toEqual({ marker: "NEW BUILD", registrations: 0, caches: 0 });
  return page.evaluate(() => Boolean(navigator.serviceWorker.controller));
}

test("one visit retires the worker a preview kept, its caches and its pinned page", async ({
  page,
}) => {
  await page.goto(origin);
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, {
    timeout: 30_000,
  });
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
  await expect.poll(() => page.evaluate(() => caches.has("preview-old-build"))).toBe(true);

  // The deploy serves a new document, but the installed worker still answers with the
  // pinned one: the stale preview a visitor cannot reload their way out of.
  phase = "deployed";
  await page.reload();
  await expect(page.locator("#marker")).toHaveText("OLD BUILD");

  // The same deploy answers /sw.js with the kill switch, and one visit is enough.
  phase = "retired";
  await page.reload({ waitUntil: "domcontentloaded" }).catch(() => undefined);
  // The page the visitor lands on was loaded with no registration left to control it.
  expect(await retired(page)).toBe(false);
  expect(new URL(page.url()).searchParams.get("sw-retired")).toBe("1");
  // Seed, the reload, and the reload the kill switch asked for — never a loop.
  expect(documents).toBeLessThanOrEqual(3);
});

test("a page that registers a worker again does not keep the reload going", async ({ page }) => {
  // The page the kill switch reloads asks for the worker again, as a build that predates
  // the preview refusal would. The retirement still finishes, once.
  deployedRegisters = true;
  phase = "retired";
  await page.goto(origin);
  // The page it reloaded registers again and the kill switch claims it once more, so the
  // page can still be controlled by that last worker — which serves no fetch handler, so
  // nothing comes from a cache. What must not happen is another navigation.
  await retired(page);
  expect(new URL(page.url()).searchParams.get("sw-retired")).toBe("1");
  expect(documents).toBeLessThanOrEqual(3);
});
