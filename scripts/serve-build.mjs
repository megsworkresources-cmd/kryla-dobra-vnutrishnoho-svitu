#!/usr/bin/env node
/**
 * Serves a completed production build the way a phone meets it.
 *
 * `node .output/server/index.mjs` answers every page and asset, but it always sends a
 * whole file and never advertises `Accept-Ranges`. WebKit will not stream an mp4 from
 * such a server: it asks for a byte range, receives the entire file instead, and stalls
 * at the first frames or reports a network media error. That is why the film suite ran
 * green against the deployed site (a CDN that answers ranges) and failed against this
 * bundle — the sky story and garden films stopped at 0.1s and the character loop fell
 * back to its still portrait.
 *
 * So files under `.output/public` are served here with real range support, and every
 * other request is proxied to the Nitro server bundle, which runs unchanged on a second
 * loopback port. Nitro's node entry listens as soon as it is imported, so it runs as a
 * child process instead of a module this script could wrap.
 *
 *   bun run build:pwa-test
 *   PORT=4173 HOST=127.0.0.1 node scripts/serve-build.mjs
 */
import { spawn } from "node:child_process";
import { createReadStream, promises as fs } from "node:fs";
import { createServer, request as httpRequest } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PORT = Number(process.env["PORT"] ?? 4173);
const HOST = process.env["HOST"] ?? "127.0.0.1";
const UPSTREAM_PORT = PORT + 1;
const OUTPUT = path.resolve(import.meta.dirname, "..", ".output");
const PUBLIC = path.join(OUTPUT, "public");

const CONTENT_TYPES = {
  ".avif": "image/avif",
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".m4a": "audio/mp4",
  ".mp3": "audio/mpeg",
  ".mp4": "video/mp4",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".webm": "video/webm",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".xml": "application/xml; charset=utf-8",
};

/** The file a request names under the build's public directory, or null for the app. */
async function publicFile(pathname) {
  // Pages are the app's, even when a same-named file exists: `/` serves the shell.
  if (pathname === "/" || pathname.endsWith("/")) return null;
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  const file = path.normalize(path.join(PUBLIC, decoded));
  if (!file.startsWith(PUBLIC + path.sep)) return null;
  const stat = await fs.stat(file).catch(() => null);
  return stat?.isFile() ? { file, stat } : null;
}

/** `bytes=start-end` / `bytes=start-` / `bytes=-suffix`, in bytes, or null. */
export function parseRange(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header ?? "");
  if (!match) return null;
  const [, rawStart = "", rawEnd = ""] = match;
  if (rawStart === "" && rawEnd === "") return null;

  let start;
  let end;
  if (rawStart === "") {
    const suffix = Number(rawEnd);
    if (!Number.isFinite(suffix) || suffix <= 0) return null;
    start = Math.max(size - suffix, 0);
    end = size - 1;
  } else {
    start = Number(rawStart);
    end = rawEnd === "" ? size - 1 : Math.min(Number(rawEnd), size - 1);
  }

  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) {
    return null;
  }
  return { start, end };
}

/** What a file request gets: the whole file, the bytes asked for, or a refusal. */
export function rangeResponse(header, size) {
  if (!header) return { status: 200 };
  const range = parseRange(header, size);
  return range ? { status: 206, ...range } : { status: 416 };
}

function servePublic(req, res, { file, stat }) {
  const etag = `"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
  const headers = {
    "content-type": CONTENT_TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream",
    "accept-ranges": "bytes",
    "last-modified": stat.mtime.toUTCString(),
    etag,
  };

  if (req.headers["if-none-match"] === etag) {
    res.writeHead(304, headers).end();
    return;
  }

  // WebKit only streams these files because they answer ranges; the test beside this
  // script pins the 200/206/416 answers so a regression cannot hide until CI plays a film.
  const range = rangeResponse(req.headers["range"], stat.size);
  if (range.status === 416) {
    res.writeHead(416, { ...headers, "content-range": `bytes */${stat.size}` }).end();
    return;
  }

  if (range.status === 206) {
    res.writeHead(206, {
      ...headers,
      "content-range": `bytes ${range.start}-${range.end}/${stat.size}`,
      "content-length": String(range.end - range.start + 1),
    });
    if (req.method === "HEAD") return res.end();
    createReadStream(file, { start: range.start, end: range.end }).pipe(res);
    return;
  }

  res.writeHead(200, { ...headers, "content-length": String(stat.size) });
  if (req.method === "HEAD") return res.end();
  createReadStream(file).pipe(res);
}

function proxyToApp(req, res) {
  const upstream = httpRequest(
    {
      host: HOST,
      port: UPSTREAM_PORT,
      method: req.method,
      path: req.url,
      headers: req.headers,
    },
    (answer) => {
      res.writeHead(answer.statusCode ?? 502, answer.headers);
      answer.pipe(res);
    },
  );
  upstream.on("error", (error) => {
    console.error(`[proxy] ${error.message}`);
    if (!res.headersSent) res.writeHead(502, { "content-type": "text/plain; charset=utf-8" });
    res.end("the application server is not answering");
  });
  req.pipe(upstream);
}

function waitForApp(deadline) {
  return new Promise((resolve) => {
    const attempt = () => {
      const probe = httpRequest({ host: HOST, port: UPSTREAM_PORT, path: "/" }, (answer) => {
        answer.resume();
        resolve(true);
      });
      probe.on("error", () => {
        if (Date.now() > deadline) return resolve(false);
        setTimeout(attempt, 250);
      });
      probe.end();
    };
    attempt();
  });
}

async function main() {
  const app = spawn(process.execPath, [path.join(OUTPUT, "server", "index.mjs")], {
    env: {
      ...process.env,
      PORT: String(UPSTREAM_PORT),
      NITRO_PORT: String(UPSTREAM_PORT),
      HOST,
      NITRO_HOST: HOST,
    },
    stdio: ["ignore", "inherit", "inherit"],
  });
  const stop = () => {
    if (!app.killed) app.kill();
  };
  process.on("exit", stop);
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, () => {
      stop();
      process.exit(0);
    });
  }

  if (!(await waitForApp(Date.now() + 60_000))) {
    stop();
    throw new Error(`the application server never answered on ${HOST}:${UPSTREAM_PORT}`);
  }

  createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", `http://${req.headers["host"] ?? `${HOST}:${PORT}`}`);
      const asset = await publicFile(url.pathname);
      if (asset) return servePublic(req, res, asset);
      return proxyToApp(req, res);
    } catch (error) {
      console.error(error);
      if (!res.headersSent) res.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
      res.end("server error");
    }
  }).listen(PORT, HOST, () => {
    console.log(
      `➜ Serving the production build on http://${HOST}:${PORT}/ (app on ${UPSTREAM_PORT})`,
    );
  });
}

// Node has no `import.meta.main`, so run only as the entry point: the unit test imports
// `parseRange`/`rangeResponse` above without starting a Nitro child or opening a port.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
