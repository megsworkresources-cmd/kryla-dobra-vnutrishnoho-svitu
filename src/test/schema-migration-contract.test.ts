import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The migrations are what a rebuild runs; the contract is what the drift check compares
 * the deployed database against. They are two views of one schema, so every object must
 * appear in both. This test keeps them from drifting apart without a database
 * connection, which also covers pull requests in CI.
 *
 * Every migration is read, not just the baseline: a new table or RPC lands in its own
 * file, and a test that only knew the baseline would report it as undeclared. A later
 * migration may also drop what an earlier one created, so those objects are subtracted
 * the same way a replaced function is.
 */
const root = process.cwd();
const migrationsDirectory = path.join(root, "supabase/migrations");
const migration = readdirSync(migrationsDirectory)
  .filter((name) => name.endsWith(".sql"))
  .sort()
  .map((name) => readFileSync(path.join(migrationsDirectory, name), "utf8"))
  .join("\n");
const contract = JSON.parse(
  readFileSync(path.join(root, "supabase/schema-contract.json"), "utf8"),
) as {
  tables: Record<string, { columns: Record<string, unknown>; policies?: Record<string, unknown> }>;
  functions: Record<string, { bodyMustInclude?: string[] }>;
};
const generatedTypes = readFileSync(path.join(root, "src/integrations/supabase/types.ts"), "utf8");

const unique = (values: string[]) => [...new Set(values)];

const droppedTables = unique(
  [...migration.matchAll(/drop table if exists public\.(\w+)/gi)].map(
    (match) => `public.${match[1]}`,
  ),
);

const migrationTables = unique(
  [...migration.matchAll(/create table if not exists public\.(\w+)/gi)].map(
    (match) => `public.${match[1]}`,
  ),
).filter((table) => !droppedTables.includes(table));

const migrationPolicies = [
  ...migration.matchAll(/create policy (?:"([^"]+)"|(\w+)) on public\.(\w+)/gi),
].map((match) => ({ name: match[1] ?? match[2], table: `public.${match[3]}` }));

/** `new_stage integer, opt_in boolean` → `integer,boolean`, the identity the drift reader builds. */
const identityArguments = (argumentsList: string) =>
  argumentsList
    .split(",")
    .map((argument) => argument.trim())
    .filter(Boolean)
    // A default is not part of the identity: PostgreSQL reports the argument's type, so
    // `p_silence interval = null` is `interval`, not `null`.
    .map((argument) => argument.replace(/\s*=\s*[\s\S]*$/, ""))
    .map((argument) => argument.split(/\s+/).pop())
    .join(",");

/** A later migration may remove an object an earlier one created; only the survivors are live. */
const droppedFunctions = unique(
  [...migration.matchAll(/drop function if exists public\.(\w+)\(([^)]*)\)/gi)].map(
    (match) => `public.${match[1]}(${identityArguments(match[2] ?? "")})`,
  ),
);

const migrationFunctions = unique(
  [...migration.matchAll(/create or replace function public\.(\w+)\(([^)]*)\)/gi)].map(
    (match) => `public.${match[1]}(${identityArguments(match[2] ?? "")})`,
  ),
).filter((identity) => !droppedFunctions.includes(identity));

describe("baseline migration and schema contract", () => {
  it("declares the same tables", () => {
    expect(new Set(migrationTables)).toEqual(new Set(Object.keys(contract.tables)));
  });

  it("declares the same policies on the same tables", () => {
    const fromMigration = migrationPolicies.map(({ table, name }) => `${table}:${name}`).sort();
    const fromContract = Object.entries(contract.tables)
      .flatMap(([table, spec]) =>
        Object.keys(spec.policies ?? {}).map((name) => `${table}:${name}`),
      )
      .sort();
    expect(fromMigration).toEqual(fromContract);
  });

  it("declares the same functions", () => {
    expect(new Set(migrationFunctions)).toEqual(new Set(Object.keys(contract.functions)));
  });

  it("documents every contract column in the migration", () => {
    for (const [table, spec] of Object.entries(contract.tables)) {
      expect(migrationTables).toContain(table);
      for (const column of Object.keys(spec.columns)) {
        expect(migration).toMatch(new RegExp(`\\b${column}\\b`));
      }
    }
  });

  it("agrees with the generated Supabase types the app compiles against", () => {
    for (const table of Object.keys(contract.tables)) {
      expect(generatedTypes).toContain(`${table.replace("public.", "")}: {`);
    }
    for (const identity of Object.keys(contract.functions)) {
      const name = identity.slice("public.".length, identity.indexOf("("));
      expect(generatedTypes).toContain(`${name}:`);
    }
  });

  it("keeps the safety fragments each RPC must contain", () => {
    // A body fragment that no longer appears in the migration would make the drift
    // check fail on a schema the migration itself creates.
    for (const [identity, spec] of Object.entries(contract.functions)) {
      const name = identity.slice("public.".length, identity.indexOf("("));
      // A later migration may replace a function with `create or replace`; the last
      // definition is the one a rebuild and the drift check actually see.
      const body = migration.slice(
        migration.lastIndexOf(`create or replace function public.${name}`),
      );
      for (const fragment of spec.bodyMustInclude ?? []) {
        const tokens = fragment
          .toLowerCase()
          .replace(/::\s*[a-z_][a-z0-9_ ]*/g, " ")
          .replace(/[^a-z0-9_]+/g, " ")
          .trim()
          .split(/\s+/)
          .join(" ");
        const bodyTokens = body
          .toLowerCase()
          .replace(/[^a-z0-9_]+/g, " ")
          .replace(/\s+/g, " ");
        expect(bodyTokens, `${identity} must contain "${fragment}"`).toContain(tokens);
      }
    }
  });
});
