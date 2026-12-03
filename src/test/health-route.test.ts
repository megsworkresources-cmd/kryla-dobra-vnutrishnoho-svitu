import { describe, expect, it, vi } from "vitest";

/**
 * `/health.json` is what an uptime monitor outside the database reads, and a monitor
 * only sees the status code. The route memoises its report for 30 s, so each case loads
 * a fresh copy with its own stubbed readiness rather than sharing that memo.
 */
async function statusFor(reachable: boolean) {
  vi.resetModules();
  vi.doMock("@/lib/health.server", () => ({
    healthReport: async () => ({
      ok: reachable,
      checkedAt: "2026-12-03T00:00:00.000Z",
      environment: "production",
      ai: { providerKey: true, disabled: false, enabled: true, offReason: null },
      database: {
        reachable,
        project: "project.supabase.co",
        runtimeProject: null,
        runtimeOverride: false,
        functions: { reserve_ai_credit: reachable, delete_my_account: reachable },
      },
    }),
  }));
  const { Route } = await import("@/routes/health[.]json");
  const route = Route as unknown as {
    options: { server: { handlers: { GET: () => Promise<Response> } } };
  };
  const response = await route.options.server.handlers.GET();
  return response.status;
}

describe("/health.json readiness status", () => {
  it("answers 503 when the database is unreachable", async () => {
    expect(await statusFor(false)).toBe(503);
  });

  it("answers 200 when the database is reachable", async () => {
    expect(await statusFor(true)).toBe(200);
  });
});
