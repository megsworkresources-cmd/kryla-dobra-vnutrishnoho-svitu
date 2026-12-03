import { describe, expect, it, vi } from "vitest";
import { healthReport, REQUIRED_FUNCTIONS } from "@/lib/health.server";

const env = {
  supabaseUrl: "https://example.supabase.co",
  supabaseKey: "publishable-key",
  providerKey: "provider-key",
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

  it("is not ready when the model key is absent, and does not call that the switch", async () => {
    const report = await healthReport({ ...env, providerKey: undefined }, answer(401));
    expect(report.ok).toBe(false);
    expect(report.ai.providerKey).toBe(false);
    // The distinction a containment check depends on: no key is not AI_DISABLED.
    expect(report.ai.disabled).toBe(false);
    expect(report.ai.offReason).toBe("no_key");
  });

  it("reports the switch even when the key is also missing", async () => {
    const report = await healthReport(
      { ...env, providerKey: undefined, aiDisabled: "1" },
      answer(401),
    );
    expect(report.ai).toEqual({
      providerKey: false,
      disabled: true,
      enabled: false,
      offReason: "disabled",
    });
    expect(report.ok).toBe(false);
  });

  it("is not ready, and not reachable, when the probe cannot be made", async () => {
    const report = await healthReport(env, vi.fn().mockRejectedValue(new Error("network down")));
    expect(report.ok).toBe(false);
    expect(report.database.reachable).toBe(false);
    expect(Object.values(report.database.functions)).toEqual([false, false]);
  });

  it("counts a database that answers 5xx as unreachable, not as deployed", async () => {
    // A paused project answers 5xx. Reading only "not 404" would call that a
    // deployed function, and a monitor outside the database only sees the status.
    const report = await healthReport(env, answer(503));
    expect(report.database.reachable).toBe(false);
    expect(Object.values(report.database.functions)).toEqual([false, false]);
    expect(report.ok).toBe(false);
  });

  it("is not ready without Supabase configuration", async () => {
    const report = await healthReport(
      { supabaseUrl: undefined, supabaseKey: undefined, providerKey: "provider-key" },
      answer(401),
    );
    expect(report.ok).toBe(false);
    expect(report.database.reachable).toBe(false);
  });

  it("stays ready when the host's runtime URL is stale, and reports the override", async () => {
    const report = await healthReport(
      { ...env, runtimeUrl: "https://stale-project.supabase.co" },
      answer(401),
    );
    expect(report.ok).toBe(true);
    expect(report.database.project).toBe("example.supabase.co");
    expect(report.database.runtimeProject).toBe("stale-project.supabase.co");
    expect(report.database.runtimeOverride).toBe(true);
  });

  it("reports no override when the runtime URL matches the built project", async () => {
    const report = await healthReport(
      { ...env, runtimeUrl: "https://example.supabase.co" },
      answer(401),
    );
    expect(report.database.runtimeOverride).toBe(false);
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
    expect(report.database.runtimeOverride).toBe(false);
    expect(serialised).not.toContain("publishable-key");
    expect(serialised).not.toContain("provider-key");
  });

  it("reports a preview deployment and keeps AI off even with a key", async () => {
    const report = await healthReport({ ...env, vercelEnv: "preview" }, answer(401));
    expect(report.environment).toBe("preview");
    expect(report.ai).toEqual({
      providerKey: true,
      disabled: false,
      enabled: false,
      offReason: "preview",
    });
    expect(report.ok).toBe(false);
  });

  it("names AI_DISABLED as the reason instead of a missing key", async () => {
    const report = await healthReport({ ...env, aiDisabled: "1" }, answer(401));
    expect(report.ai).toEqual({
      providerKey: true,
      disabled: true,
      enabled: false,
      offReason: "disabled",
    });
    expect(report.ok).toBe(false);
  });

  it("reports production as available and an unlabelled host as unknown", async () => {
    const unknown = await healthReport(env, answer(401));
    expect(unknown.environment).toBe("unknown");
    expect(unknown.ai).toEqual({
      providerKey: true,
      disabled: false,
      enabled: true,
      offReason: null,
    });

    const production = await healthReport({ ...env, vercelEnv: "production" }, answer(401));
    expect(production.environment).toBe("production");
    expect(production.ai.enabled).toBe(true);
  });
});
