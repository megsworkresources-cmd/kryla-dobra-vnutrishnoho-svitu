#!/usr/bin/env node
/**
 * Compares the deployed Supabase schema with `supabase/schema-contract.json` and the
 * baseline migration, and fails on drift.
 *
 * This project was built in the dashboard, so the live database is the only place some
 * objects ever existed. The baseline migration and the contract now record what they
 * should be; this check is what keeps the record honest. It reads the catalogue only —
 * no table contents, no writes (except `--write`, which rewrites the local contract).
 *
 * The deployed schema can be read two ways, and the check picks whichever is available:
 *
 *   node scripts/schema-drift.mjs                     # public read, no password
 *   SUPABASE_DB_URL='postgresql://...' bun run db:drift           # direct connection
 *   SUPABASE_DB_PASSWORD='...' bun run db:drift      # assembles the pooler URI
 *   node scripts/schema-drift.mjs --write            # adopt the live schema
 *
 * Without a connection string it calls the read-only definer function
 * `public.schema_snapshot()` through PostgREST with the publishable key from the committed
 * `.env.production` (migration 20261201170000). That function returns exactly the rows the
 * direct reader selects, so both paths run the same comparison and neither needs a secret.
 * A full connection string still wins when one is set: it also works offline and on a
 * database where the function has not been deployed yet.
 *
 * The connection string is read from SUPABASE_DB_URL, LOVABLE_DB_MIGRATION_URL,
 * POSTGRES_URL or DATABASE_URL; when none is set but SUPABASE_DB_PASSWORD is, the
 * pooler URI is assembled from it and the project ref. It is never printed.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import postgres from "postgres";
import { diffSchema } from "./schema-drift-core.mjs";
import { callPublicRpc, hasPublicConfig } from "./public-view.mjs";

// Local values live in .env.local (untracked); .env is kept for older checkouts.
for (const file of [".env.local", ".env"]) {
  try {
    process.loadEnvFile?.(file);
  } catch {
    // A missing file is fine: the check reports that it is not configured.
  }
}

const CONTRACT_PATH = path.resolve("supabase/schema-contract.json");

const { values } = parseArgs({
  options: {
    url: { type: "string" },
    contract: { type: "string", default: CONTRACT_PATH },
    write: { type: "boolean", default: false },
    help: { type: "boolean", short: "h", default: false },
  },
});

if (values.help) {
  console.log(
    [
      "Usage: node scripts/schema-drift.mjs [--write] [--url <connection string>]",
      "",
      "  --write    replace the contract with what the live database reports",
      "  --url      connection string; otherwise read from the environment, or fall back",
      "             to the public schema_snapshot() function with the publishable key",
      "",
      "Reads only the PostgreSQL catalogue: tables, columns, RLS, policies, grants and",
      "function signatures. Table contents are never read and nothing is modified.",
    ].join("\n"),
  );
  process.exit(0);
}

/**
 * Only the password has to be stored: the project ref and the pooler host are not
 * secrets, and the full URI from the dashboard is long enough that pasting it into a
 * secret goes wrong. Supabase requires TLS and its direct host is IPv6-only, so the
 * assembled URI uses the transaction pooler on 6543.
 */
function poolerUrlFromPassword() {
  const password = process.env.SUPABASE_DB_PASSWORD;
  if (!password) return undefined;
  const ref = process.env.SUPABASE_PROJECT_REF || "pahlmmtskmlrhcuevdyc";
  const user = process.env.SUPABASE_DB_USER || `postgres.${ref}`;
  const host = process.env.SUPABASE_POOLER_HOST || "aws-1-us-east-1.pooler.supabase.com";
  const port = process.env.SUPABASE_POOLER_PORT || "6543";
  // encodeURIComponent leaves !'()* unescaped; PostgreSQL userinfo needs them escaped.
  const encoded = encodeURIComponent(password).replace(
    /[!'()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `postgresql://${user}:${encoded}@${host}:${port}/postgres`;
}

const databaseUrl =
  values.url ??
  process.env.SUPABASE_DB_URL ??
  poolerUrlFromPassword() ??
  process.env.LOVABLE_DB_MIGRATION_URL ??
  process.env.POSTGRES_URL ??
  process.env.DATABASE_URL ??
  "";

if (!databaseUrl && !hasPublicConfig()) {
  console.error(
    [
      "✗ no way to read the deployed schema: no connection string and no publishable key.",
      "",
      "The check normally reads public.schema_snapshot() with the publishable key from",
      ".env.production, so it needs no secret. Either run it from a full checkout, or set:",
      "",
      "  SUPABASE_URL=https://<ref>.supabase.co SUPABASE_PUBLISHABLE_KEY=... bun run db:drift",
      "",
      "A direct connection still works and takes precedence:",
      "",
      "  SUPABASE_DB_PASSWORD='...' bun run db:drift   # assembles the pooler URI",
      "  SUPABASE_DB_URL='postgresql://...' bun run db:drift",
    ].join("\n"),
  );
  process.exit(1);
}

const contractPath = path.resolve(values.contract);
let contract;
try {
  contract = JSON.parse(readFileSync(contractPath, "utf8"));
} catch (error) {
  console.error(
    `✗ cannot read the schema contract at ${path.relative(process.cwd(), contractPath)}: ${error.message}`,
  );
  if (!values.write) process.exit(1);
  contract = {};
}

const sql = databaseUrl
  ? postgres(databaseUrl, {
      max: 1,
      connect_timeout: 15,
      // Supabase requires TLS; a local override opts out with ?sslmode=disable.
      ssl: /sslmode=disable/.test(databaseUrl) ? false : "require",
      // The direct host is IPv6-only on new projects, so CI reaches the database
      // through Supavisor, whose default 6543 port is transaction mode. That mode
      // cannot keep prepared statements between transactions, so send unnamed ones.
      prepare: false,
      onnotice: () => {},
    })
  : undefined;

const redact = (text) =>
  databaseUrl ? String(text).split(databaseUrl).join("<database url>") : String(text);

/**
 * The rows the direct queries select, as the SQL function returns them: six labelled
 * arrays. Keeping one shape means both readers feed one comparison.
 *
 * @typedef {{
 *   tables: any[],
 *   columns: any[],
 *   policies: any[],
 *   tableGrants: any[],
 *   functions: any[],
 *   functionGrants: any[]
 * }} SnapshotRows
 */

/**
 * @param {SnapshotRows} rows
 * @returns {import("./schema-drift-core.mjs").SchemaSnapshot}
 */
function snapshotFromRows({ tables, columns, policies, tableGrants, functions, functionGrants }) {
  /** @type {import("./schema-drift-core.mjs").SchemaSnapshot} */
  const snapshot = { tables: {}, functions: {} };
  const addGrant = (target, role, privilege) => {
    target[role] = [...(target[role] ?? []), privilege];
  };

  for (const row of tables) {
    snapshot.tables[row.table_name] = {
      rls: Boolean(row.rls),
      columns: {},
      grants: { anon: [], authenticated: [] },
      policies: {},
    };
  }
  for (const row of columns) {
    const table = snapshot.tables[`public.${row.table_name}`];
    if (!table) continue;
    table.columns[row.column_name] = {
      type: row.data_type,
      nullable: row.is_nullable === "YES",
      default: row.column_default ?? null,
    };
  }
  for (const row of tableGrants) {
    const table = snapshot.tables[`public.${row.table_name}`];
    if (table) addGrant(table.grants, row.grantee, row.privilege_type);
  }
  for (const row of policies) {
    const table = snapshot.tables[`public.${row.tablename}`];
    if (!table) continue;
    table.policies[row.policyname] = {
      command: row.cmd,
      roles: row.roles ?? [],
      permissive: row.permissive === "PERMISSIVE",
      using: row.qual ?? null,
      check: row.with_check ?? null,
    };
  }

  /** @type {Map<string, string>} */
  const identityByName = new Map();
  for (const row of functions) {
    identityByName.set(row.name, row.identity);
    snapshot.functions[row.identity] = {
      returns: row.returns,
      security: row.security,
      volatility: row.volatility,
      config: row.config ?? [],
      grants: { anon: [], authenticated: [] },
      body: row.body ?? "",
    };
  }
  for (const row of functionGrants) {
    const identity = identityByName.get(row.routine_name);
    if (!identity) continue;
    addGrant(snapshot.functions[identity].grants, row.grantee, row.privilege_type);
  }

  return snapshot;
}

/** Build the snapshot over a direct connection: the path that works without the RPC. */
async function readSnapshotDirect(client) {
  const [tables, columns, policies, tableGrants, functions, functionGrants] = await Promise.all([
    client`
      select n.nspname || '.' || c.relname as table_name, c.relrowsecurity as rls
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where c.relkind = 'r' and n.nspname = 'public'
      order by 1
    `,
    client`
      select table_name, column_name, data_type, is_nullable, column_default
      from information_schema.columns
      where table_schema = 'public'
      order by table_name, ordinal_position
    `,
    client`
      select tablename, policyname, permissive, roles, cmd, qual, with_check
      from pg_policies
      where schemaname = 'public'
      order by tablename, policyname
    `,
    client`
      select table_name, grantee, privilege_type
      from information_schema.role_table_grants
      where table_schema = 'public' and grantee in ('anon', 'authenticated')
    `,
    client`
      select
        -- Identity arguments keep parameter names on PostgreSQL 17 ("new_stage integer,
        -- opt_in boolean"), so build the bare signature the contract lists instead.
        format('%I.%I(%s)', n.nspname, p.proname, replace(oidvectortypes(p.proargtypes), ', ', ',')) as identity,
        p.proname as name,
        pg_get_function_result(p.oid) as returns,
        case when p.prosecdef then 'DEFINER' else 'INVOKER' end as security,
        case p.provolatile when 'v' then 'VOLATILE' when 's' then 'STABLE' else 'IMMUTABLE' end as volatility,
        coalesce(p.proconfig, '{}'::text[]) as config,
        p.prosrc as body
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.prokind = 'f'
      order by 1
    `,
    client`
      select routine_name, grantee, privilege_type
      from information_schema.role_routine_grants
      where routine_schema = 'public' and grantee in ('anon', 'authenticated')
    `,
  ]);
  return snapshotFromRows({ tables, columns, policies, tableGrants, functions, functionGrants });
}

/** Build the snapshot from the public RPC: no password, no secret, no direct connection. */
async function readSnapshotPublic() {
  const answer = await callPublicRpc("schema_snapshot");
  if (!answer || typeof answer !== "object") {
    throw new Error("schema_snapshot() did not answer with an object");
  }
  const rows = /** @type {Partial<SnapshotRows>} */ (answer);
  return snapshotFromRows({
    tables: rows.tables ?? [],
    columns: rows.columns ?? [],
    policies: rows.policies ?? [],
    tableGrants: rows.tableGrants ?? [],
    functions: rows.functions ?? [],
    functionGrants: rows.functionGrants ?? [],
  });
}

/** The contract as the live database reports it, keeping the reviewed safety fragments. */
function contractFromLive(live, previous) {
  const tables = {};
  for (const [name, table] of Object.entries(live.tables)) {
    tables[name] = {
      rls: table.rls,
      columns: table.columns,
      grants: table.grants,
      policies: table.policies,
    };
  }
  const functions = {};
  for (const [identity, fn] of Object.entries(live.functions)) {
    functions[identity] = {
      returns: fn.returns,
      security: fn.security,
      volatility: fn.volatility,
      config: fn.config,
      grants: fn.grants,
      ...(previous.functions?.[identity]?.bodyMustInclude
        ? { bodyMustInclude: previous.functions[identity].bodyMustInclude }
        : {}),
    };
  }
  return {
    $comment:
      previous.$comment ??
      "Expected shape of the deployed public schema; compared by scripts/schema-drift.mjs.",
    tables,
    functions,
  };
}

try {
  const live = sql ? await readSnapshotDirect(sql) : await readSnapshotPublic();

  if (values.write) {
    const next = contractFromLive(live, contract);
    writeFileSync(contractPath, `${JSON.stringify(next, null, 2)}\n`);
    console.log(
      `✓ wrote ${path.relative(process.cwd(), contractPath)} from the live database ` +
        `(${Object.keys(live.tables).length} tables, ${Object.keys(live.functions).length} functions)`,
    );
    console.log(
      "  Review the file against supabase/migrations before committing: --write adopts the database, it does not judge it.",
    );
    process.exit(0);
  }

  const report = diffSchema(contract, live);
  for (const warning of report.warnings) console.warn(`! ${warning}`);
  for (const failure of report.failures) console.error(`✗ ${failure}`);

  if (report.failures.length > 0) {
    console.error(
      `\n✗ schema drift: ${report.failures.length} difference(s) between the live database and ` +
        `supabase/schema-contract.json.\n` +
        "  Either the migration is missing a change that was made in the dashboard, or the\n" +
        "  dashboard was changed without a migration. Bring the two back together:\n" +
        "    · add the change to supabase/migrations/ so it is versioned, or\n" +
        "    · if the contract is stale, run `bun run db:drift --write` and review the diff.",
    );
    process.exitCode = 1;
  } else {
    console.log(
      `✓ deployed schema matches the contract: ${report.checked.tables} tables, ` +
        `${report.checked.policies} policies, ${report.checked.functions} functions ` +
        `(read ${sql ? "over a direct connection" : "through schema_snapshot() with the publishable key"})`,
    );
  }
} catch (error) {
  console.error(`✗ schema check failed: ${redact(error?.message ?? error)}`);
  process.exitCode = 1;
} finally {
  await sql?.end({ timeout: 5 });
}
