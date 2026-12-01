/**
 * Reads a public, aggregate-only view or a read-only definer RPC through PostgREST with
 * the publishable key, so a check can look at the database without the database password.
 *
 * Only views and functions that are safe for a browser to read may be passed here: the key
 * is public by design and ships inside the app.
 */

const LOCAL_ENV_FILES = [".env.production", ".env.local"];

/**
 * The Supabase URL and publishable key the app itself uses. Both are public values from
 * the committed `.env.production`, with the environment taking precedence.
 *
 * @returns {{ url: string, key: string }}
 */
export function publicSupabaseConfig() {
  for (const file of LOCAL_ENV_FILES) {
    try {
      process.loadEnvFile?.(file);
    } catch {
      // A missing file is fine: the caller reports that it cannot look.
    }
  }
  // GitHub Actions sets a missing `vars.*` to an empty string, not to undefined, so an
  // empty value has to fall through to the committed `.env.production` rather than win.
  const firstSet = (...values) => values.find((value) => value && value.trim()) ?? "";
  return {
    url: firstSet(process.env.SUPABASE_URL, process.env.VITE_SUPABASE_URL).replace(/\/+$/, ""),
    key: firstSet(
      process.env.SUPABASE_PUBLISHABLE_KEY,
      process.env.VITE_SUPABASE_PUBLISHABLE_KEY,
      process.env.SUPABASE_ANON_KEY,
    ),
  };
}

/**
 * @param {string} view name of a public view, without a schema prefix
 * @param {{ timeoutMs?: number }} [options]
 * @returns {Promise<Record<string, unknown>[]>} rows, as PostgREST returns them
 */
export async function readPublicView(view, { timeoutMs = 15000 } = {}) {
  const { url, key } = publicSupabaseConfig();
  if (!url || !key) {
    throw new Error(
      "no Supabase URL or publishable key; set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY",
    );
  }

  const response = await fetch(`${url}/rest/v1/${view}?select=*`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(`HTTP ${response.status} from ${view}: ${body.slice(0, 200)}`);
  }
  const rows = await response.json();
  if (!Array.isArray(rows)) throw new Error(`${view} did not answer with rows`);
  return rows;
}

/**
 * Calls a read-only RPC the same way, for answers that a single view cannot shape (the
 * schema snapshot, the sign-up counts). `grant execute` to `anon` is what decides whether
 * the call is allowed; a function that is not granted fails here with 401/403.
 *
 * @param {string} name function name, without a schema prefix
 * @param {{ arguments?: Record<string, unknown>, timeoutMs?: number }} [options]
 * @returns {Promise<unknown>} the function's JSON answer
 */
export async function callPublicRpc(name, { arguments: args = {}, timeoutMs = 20000 } = {}) {
  const { url, key } = publicSupabaseConfig();
  if (!url || !key) {
    throw new Error(
      "no Supabase URL or publishable key; set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY",
    );
  }

  const response = await fetch(`${url}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(`HTTP ${response.status} from ${name}(): ${body.slice(0, 200)}`);
  }
  return response.json();
}

/**
 * Whether the public read path can be attempted at all (URL plus publishable key).
 *
 * @returns {boolean}
 */
export function hasPublicConfig() {
  const { url, key } = publicSupabaseConfig();
  return Boolean(url && key);
}

/**
 * GitHub Actions exposes its output file; writing nothing keeps a local run quiet.
 *
 * @param {Record<string, string | number>} values
 */
export async function writeGithubOutputs(values) {
  const file = process.env.GITHUB_OUTPUT;
  if (!file) return;
  const { appendFile } = await import("node:fs/promises");
  const lines = Object.entries(values)
    .map(([name, value]) => `${name}=${value}`)
    .join("\n");
  await appendFile(file, `${lines}\n`);
}
