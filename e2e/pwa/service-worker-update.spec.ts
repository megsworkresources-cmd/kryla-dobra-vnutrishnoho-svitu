/**
 * Does a phone that already has the app pick up a new build?
 *
 * The unit test beside `createTakeoverReloader` proves the reload decision; only a browser
 * can prove the rest of the path: that the generated worker's `skipWaiting`/`clientsClaim`
 * let a second build replace the first, and that the page then reloads exactly once
 * instead of keeping the old stylesheet.
 *
 * Two complete builds are generated with the same `pwaWorkboxOptions()` the production
 * worker uses, served from one fixture origin, and swapped underneath a live page. Nothing
 * here registers a worker on a preview host or touches the deployed app.
 */
import { createServer, type Server } from "node:http";
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { extname, isAbsolute, join, relative, resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { build } from "esbuild";
import { pwaWorkboxOptions } from "../../scripts/pwa-workbox";
import { verifyPwaOutput } from "../../scripts/pwa-build";

const require = createRequire(import.meta.url);
// The generator vite-plugin-pwa itself uses, so the fixture worker is the production policy.
const { generateSW } = require("workbox-build") as {
  generateSW: (options: Record<string, unknown>) => Promise<{ count: number }>;
};

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".png": "image/png",
  ".webmanifest": "application/manifest+json",
};

type Version = "v1" | "v2";

let server: Server;
let origin = "";
let fixtures: Record<Version, string>;
let active: Version = "v1";

function harness(version: Version): string {
  // The page imports the app's own reloader, so the reload policy under test is the one
  // the app ships rather than a copy of it. `loads`/`reloads` live in sessionStorage,
  // which survives the reload, so one load followed by exactly one reload reads 2/1.
  return `<!doctype html>
<html lang="uk">
  <head><meta charset="utf-8" /><title>worker update fixture</title></head>
  <body data-version="${version}">
    <script type="module">
      import { createTakeoverReloader } from "/pwa-register.js";
      sessionStorage.setItem("loads", String(Number(sessionStorage.getItem("loads") ?? "0") + 1));
      const reload = createTakeoverReloader({
        hadController: Boolean(navigator.serviceWorker.controller),
        reload: () => {
          sessionStorage.setItem("reloads", String(Number(sessionStorage.getItem("reloads") ?? "0") + 1));
          location.reload();
        },
      });
      navigator.serviceWorker.addEventListener("controllerchange", reload);
      navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => undefined);
    </script>
  </body>
</html>
`;
}

async function buildVersion(root: string, version: Version, reloader: string) {
  await mkdir(join(root, "assets"), { recursive: true });
  await writeFile(join(root, "assets/app.js"), `console.log("${version}");`);
  await writeFile(join(root, "assets/app.css"), `body { color: ${version} }`);
  await writeFile(join(root, "offline.html"), `<!doctype html><title>offline ${version}</title>`);
  await writeFile(join(root, "manifest.webmanifest"), "{}");
  await copyFile("public/icon-192.png", join(root, "icon-192.png"));
  await writeFile(join(root, "pwa-register.js"), reloader);
  await writeFile(join(root, "index.html"), harness(version));

  await generateSW({
    ...pwaWorkboxOptions(),
    globDirectory: root,
    swDest: join(root, "sw.js"),
    // The harness and the reloader are fetched from the network like the app's own
    // HTML, so the test never measures a precached copy of the page it is driving.
    globIgnores: ["index.html", "pwa-register.js"],
  });
  // Fails loudly if the fixture worker is not a complete production-shaped precache.
  await verifyPwaOutput(root);
}

test.beforeAll(async () => {
  const reloader = await build({
    entryPoints: ["src/lib/pwa-register.ts"],
    bundle: true,
    format: "esm",
    write: false,
    logLevel: "silent",
  });
  const module = reloader.outputFiles[0]?.text ?? "";

  const root = await mkdtemp(join(tmpdir(), "pwa-update-"));
  fixtures = { v1: join(root, "v1"), v2: join(root, "v2") };
  await buildVersion(fixtures.v1, "v1", module);
  await buildVersion(fixtures.v2, "v2", module);

  server = createServer(async (request, response) => {
    const root = fixtures[active];
    const pathname = (request.url ?? "/").split("?")[0] ?? "/";
    // Resolve the request target inside the fixture root and refuse anything that
    // normalises out of it, so a raw target such as `/../../etc/passwd` cannot read
    // past the temporary directory the fixtures were written to.
    const target = resolve(root, pathname === "/" ? "index.html" : `.${pathname}`);
    const inside = relative(root, target);
    if (inside.startsWith("..") || isAbsolute(inside)) {
      response.writeHead(404).end("not found");
      return;
    }
    try {
      const body = await readFile(target);
      response.writeHead(200, {
        "content-type": CONTENT_TYPES[extname(target)] ?? "application/octet-stream",
        // The worker script must be re-fetched when the test asks for an update.
        "cache-control": "no-store",
      });
      response.end(body);
    } catch {
      response.writeHead(404).end("not found");
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("fixture server did not bind");
  origin = `http://127.0.0.1:${address.port}`;
});

test.afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

test("a second build replaces the installed worker and reloads the page once", async ({ page }) => {
  active = "v1";
  await page.goto(origin);

  // The very first claim must not reload the page it just loaded.
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  expect(await page.evaluate(() => sessionStorage.getItem("reloads"))).toBeNull();

  // The phone that already visited opens a page that is controlled from the start, so
  // reload once here and count from that load: a first visit has no earlier build to
  // replace and would never take the reload branch.
  await page.reload();
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await expect(page.locator("body")).toHaveAttribute("data-version", "v1");
  await page.evaluate(() => {
    sessionStorage.clear();
    sessionStorage.setItem("loads", "1");
  });
  expect(await page.evaluate(() => sessionStorage.getItem("reloads"))).toBeNull();

  // A deploy lands while the page is open.
  active = "v2";
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    await registration?.update();
  });

  // The reload destroys and recreates the execution context, so tolerate that while polling.
  await expect
    .poll(
      async () => {
        try {
          return await page.evaluate(() => sessionStorage.getItem("reloads"));
        } catch {
          return "reloading";
        }
      },
      { timeout: 45_000, intervals: [250, 500, 1000] },
    )
    .toBe("1");

  await page.waitForLoadState("load");

  const state = await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    return {
      loads: sessionStorage.getItem("loads"),
      reloads: sessionStorage.getItem("reloads"),
      waiting: Boolean(registration?.waiting),
      active: Boolean(registration?.active),
      version: document.body.dataset["version"],
    };
  });

  // v2 is the active worker rather than a waiting one, the page is the new build, and the
  // upgrade cost exactly one load and one reload.
  expect(state).toEqual({ loads: "2", reloads: "1", waiting: false, active: true, version: "v2" });
});
