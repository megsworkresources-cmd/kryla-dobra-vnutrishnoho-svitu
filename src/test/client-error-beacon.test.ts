import { describe, expect, it, vi } from "vitest";
import {
  chunkRecoveryScript,
  clientErrorRoute,
  createClientErrorReporter,
} from "@/lib/client-error-beacon";

describe("what a client error report may contain", () => {
  it("keeps a router pattern, which is the same for every child on that page", () => {
    expect(clientErrorRoute("/clouds/$id")).toBe("/clouds/$id");
    expect(clientErrorRoute("/")).toBe("/");
  });

  it("reduces a resolved page to its first app-shaped segment", () => {
    expect(clientErrorRoute("/clouds/abc", "/clouds/abc")).toBe("/clouds");
  });

  it("never echoes text a child could have typed", () => {
    expect(clientErrorRoute("/helper/Моя казка?q=секрет", "/helper/Моя казка")).toBe("/helper");
    expect(clientErrorRoute("Моя казка", "/")).toBe("/");
    expect(clientErrorRoute("<img src=x>", "/world")).toBe("/world");
    expect(clientErrorRoute(`/${"a".repeat(200)}`, "/story")).toBe("/story");
  });
});

describe("the runtime beacon", () => {
  it("sends two keys and nothing else", () => {
    const sent: string[] = [];
    const report = createClientErrorReporter({ enabled: true, send: (body) => sent.push(body) });

    expect(report("render", "/helper")).toBe(true);
    expect(sent).toHaveLength(1);
    expect(JSON.parse(sent[0] ?? "")).toEqual({ kind: "render", route: "/helper" });
  });

  it("reports each failure once per load and stops at four", () => {
    const sent: string[] = [];
    const report = createClientErrorReporter({ enabled: true, send: (body) => sent.push(body) });

    expect(report("render", "/world")).toBe(true);
    expect(report("render", "/world")).toBe(false);
    for (const route of ["/clouds", "/forest", "/story", "/garden", "/settings"]) {
      report("chunk", route);
    }

    expect(sent).toHaveLength(4);
  });

  it("sends nothing when reporting is off, as it is in dev and preview hosts", () => {
    const send = vi.fn();
    const report = createClientErrorReporter({ enabled: false, send });

    expect(report("chunk", "/world")).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });
});

describe("the inline chunk script", () => {
  it("reports a chunk failure before reloading, from the page that never mounted", () => {
    const send = vi.fn();
    Object.defineProperty(navigator, "sendBeacon", { value: send, configurable: true });
    // The reload guard: the script must not reload the page it is testing.
    sessionStorage.setItem("tm-chunk-reload", String(Date.now()));
    window.history.replaceState({}, "", "/world");

    new Function(chunkRecoveryScript({ report: true }))();
    window.dispatchEvent(new Event("vite:preloadError"));

    expect(send).toHaveBeenCalledWith(
      "/client-errors",
      JSON.stringify({ kind: "chunk", route: "/world" }),
    );
  });

  it("keeps the reload but sends nothing from a dev server", () => {
    const script = chunkRecoveryScript({ report: false });

    expect(script).not.toContain("/client-errors");
    expect(script).toContain("location.reload");
    expect(script).toContain("vite:preloadError");
  });
});
