import { describe, expect, it } from "vitest";
import {
  SUPABASE_PROJECT_REF,
  SUPABASE_PUBLISHABLE_KEY,
  SUPABASE_URL,
  namesRetiredProject,
  resolveSupabaseProjectRef,
  resolveSupabaseTarget,
} from "../lib/supabase-project";

const RETIRED_URL = "https://ftqdpebplmucvnzyltry.supabase.co";

describe("supabase project", () => {
  it("sends a build configured for the retired project to the supported one", () => {
    expect(resolveSupabaseTarget(RETIRED_URL, "legacy-anon-jwt")).toEqual({
      url: SUPABASE_URL,
      key: SUPABASE_PUBLISHABLE_KEY,
      redirected: true,
    });
  });

  it("fills in the supported project when no host configured anything", () => {
    expect(resolveSupabaseTarget(undefined, undefined)).toEqual({
      url: SUPABASE_URL,
      key: SUPABASE_PUBLISHABLE_KEY,
      redirected: true,
    });
  });

  it("leaves any other project exactly as configured", () => {
    const url = "https://another-project.supabase.co";
    expect(resolveSupabaseTarget(url, "sb_publishable_custom")).toEqual({
      url,
      key: "sb_publishable_custom",
      redirected: false,
    });
  });

  it("pairs a supported project with a key when the key is missing", () => {
    const target = resolveSupabaseTarget(SUPABASE_URL, undefined);
    expect(target.url).toBe(SUPABASE_URL);
    expect(target.key).toBe(SUPABASE_PUBLISHABLE_KEY);
    expect(target.redirected).toBe(false);
  });

  it("resolves the project ref used for the MCP issuer", () => {
    expect(resolveSupabaseProjectRef(undefined)).toBe(SUPABASE_PROJECT_REF);
    expect(resolveSupabaseProjectRef("ftqdpebplmucvnzyltry")).toBe(SUPABASE_PROJECT_REF);
    expect(resolveSupabaseProjectRef("some-other-ref")).toBe("some-other-ref");
  });

  it("recognises the retired project in a URL or a bare ref", () => {
    expect(namesRetiredProject(RETIRED_URL)).toBe(true);
    expect(namesRetiredProject("ftqdpebplmucvnzyltry")).toBe(true);
    expect(namesRetiredProject(SUPABASE_URL)).toBe(false);
    expect(namesRetiredProject(undefined)).toBe(false);
  });
});
