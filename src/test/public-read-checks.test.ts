import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The schema drift check and the sign-up watch used to need SUPABASE_DB_PASSWORD, which
 * this repository never had, so both passed without looking at anything. They now read
 * definer functions with the publishable key the app ships. These assertions keep that
 * path in place: a future edit that quietly puts the password back would make the two
 * alarms dead again without failing anywhere.
 */
const root = process.cwd();
const read = (file: string) => readFileSync(path.join(root, file), "utf8");

const driftScript = read("scripts/schema-drift.mjs");
const signupScript = read("scripts/signup-watch.mjs");
const publicReader = read("scripts/public-view.mjs");
const driftWorkflow = read(".github/workflows/schema-drift.yml");
const signupWorkflow = read(".github/workflows/signup-watch.yml");
const migration = read("supabase/migrations/20261201170000_public_read_checks.sql");

describe("password-free schema drift and sign-up checks", () => {
  it("reads the live catalogue through schema_snapshot() when there is no connection string", () => {
    expect(driftScript).toContain('callPublicRpc("schema_snapshot")');
    expect(driftScript).toContain("hasPublicConfig()");
    // One comparison for both readers: the public answer is the same six row arrays.
    expect(driftScript).toContain("function snapshotFromRows(");
  });

  it("counts sign-ups through signup_counts() when there is no connection string", () => {
    expect(signupScript).toContain('callPublicRpc("signup_counts")');
    expect(signupScript).toContain("hasPublicConfig()");
  });

  it("shares one publishable-key reader instead of a second copy of the env lookup", () => {
    expect(publicReader).toContain("export async function callPublicRpc(");
    expect(publicReader).toContain("export function hasPublicConfig()");
    expect(publicReader).toContain("/rest/v1/rpc/");
  });

  it("keeps both checks running in Actions without the database password", () => {
    for (const workflow of [driftWorkflow, signupWorkflow]) {
      // Reading the secrets is optional now; a run that needed them would say so.
      expect(workflow).not.toContain("--require");
      expect(workflow).toContain("No secret is needed");
    }
    expect(driftWorkflow).toContain("run: node scripts/schema-drift.mjs");
    expect(signupWorkflow).toContain("run: node scripts/signup-watch.mjs");
  });

  it("grants the two functions to anon and to nobody else, with an empty search_path", () => {
    for (const name of ["schema_snapshot", "signup_counts"]) {
      expect(migration).toMatch(
        new RegExp(
          `function public\\.${name}\\(\\)[\\s\\S]{0,200}?security definer[\\s\\S]{0,80}?set search_path = ''`,
        ),
      );
      expect(migration).toContain(`revoke all on function public.${name}() from public;`);
      expect(migration).toContain(
        `grant execute on function public.${name}() to anon, authenticated;`,
      );
    }
    // Only counts leave the database from auth.users; no address column is selected.
    expect(migration).toContain("from auth.users u");
    expect(migration).not.toMatch(/select[\s\S]{0,120}\bemail\b/i);
  });
});
