import { describe, expect, it, vi } from "vitest";
import { healthReport, REQUIRED_FUNCTIONS } from "@/lib/health.server";

const env = {
  supabaseUrl: "https://example.supabase.co",
  supabaseKey: "publishable-key",
  providerKey: "provider-key",
  clientUrl: "https://example.supabase.co",
};

/** PostgREST answers 404 only when the function cannot be resolved. */
const answer = (status: number) => vi.fn().mockResolvedValue(new Response(null, { status }));

describe("readiness report", () => {
  it("is ready when the key and both functions are present", async () => {
    const report = await healthReport(env, answer(401));
    expect(report.ok).toBe(true);
    expect(report.ai.providerKey).toBe(true);
    expect(report.database.reachable).toBe(true);
    for (const name of Object.keys(REQUIRED_FUNCTIONS)) {
      expect(report.database.functions[name]).toBe(true);
    }
  });

  it("names a missing function without failing the reachability check", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(new Response(null, { status: 404 }));
    const report = await healthReport(env, fetchImpl);
    expect(report.ok).toBe(false);
    expect(report.database.reachable).toBe(true);
    expect(report.database.functions["reserve_ai_credit"]).toBe(true);
    expect(report.database.functions["delete_my_account"]).toBe(false);
  });

  it("is not ready when the model key is absent", async () => {
    const report = await healthReport({ ...env, providerKey: undefined }, answer(401));
    expect(report.ok).toBe(false);
    expect(report.ai.providerKey).toBe(false);
  });

  it("is not ready, and not reachable, when the probe cannot be made", async () => {
    const report = await healthReport(
      env,
      vi.fn().mockRejectedValue(new Error("network down")),
    );
    expect(report.ok).toBe(false);
    expect(report.database.reachable).toBe(false);
    expect(Object.values(report.database.functions)).toEqual([false, false]);
  });

  it("is not ready without Supabase configuration", async () => {
    const report = await healthReport(
      { supabaseUrl: undefined, supabaseKey: undefined, providerKey: "provider-key" },
      answer(401),
    );
    expect(report.ok).toBe(false);
    expect(report.database.reachable).toBe(false);
  });

  it("is not ready when the server and the browser use different projects", async () => {
    const report = await healthReport(
      { ...env, supabaseUrl: "https://server-project.supabase.co" },
      answer(401),
    );
    expect(report.ok).toBe(false);
    expect(report.database.project).toBe("server-project.supabase.co");
    expect(report.database.clientProject).toBe("example.supabase.co");
    expect(report.database.sameProject).toBe(false);
  });

  it("does not call an unknown browser project a mismatch", async () => {
    const report = await healthReport({ ...env, clientUrl: undefined }, answer(401));
    expect(report.database.sameProject).toBeNull();
    expect(report.ok).toBe(true);
  });

  it("resolves each function by its argument names, not by a guessed path", async () => {
    const fetchImpl = answer(403);
    await healthReport(env, fetchImpl);
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(String(url)).toBe("https://example.supabase.co/rest/v1/rpc/reserve_ai_credit");
    expect(JSON.parse(String(init.body))).toEqual(
      Object.fromEntries(REQUIRED_FUNCTIONS["reserve_ai_credit"]!.map((arg) => [arg, null])),
    );
  });

  it("names the project it probed but never echoes a key", async () => {
    const report = await healthReport(env, answer(401));
    const serialised = JSON.stringify(report);
    expect(report.database.project).toBe("example.supabase.co");
    expect(report.database.sameProject).toBe(true);
    expect(serialised).not.toContain("publishable-key");
    expect(serialised).not.toContain("provider-key");
  });
});
