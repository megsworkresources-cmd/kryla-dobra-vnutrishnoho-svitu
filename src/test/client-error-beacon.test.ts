import { describe, expect, it, vi } from "vitest";
import {
  CLIENT_ERROR_BEACON_PATH,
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
  /** Run the script as the browser does: as the inline script that is currently running. */
  function runInline(beacon?: string) {
    const el = document.createElement("script");
    if (beacon) el.setAttribute("data-beacon", beacon);
    Object.defineProperty(document, "currentScript", { value: el, configurable: true });
    new Function(chunkRecoveryScript())();
  }

  it("sends only when the document hands it an endpoint, and never builds it in", () => {
    const send = vi.fn();
    Object.defineProperty(navigator, "sendBeacon", { value: send, configurable: true });
    // The reload guard: the script must not reload the page it is testing.
    sessionStorage.setItem("tm-chunk-reload", String(Date.now()));
    window.history.replaceState({}, "", "/world");

    // Dev: the element carries no attribute, so a broken chunk only reloads.
    runInline();
    window.dispatchEvent(new Event("vite:preloadError"));
    expect(send).not.toHaveBeenCalled();

    runInline(CLIENT_ERROR_BEACON_PATH);
    window.dispatchEvent(new Event("vite:preloadError"));

    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(
      CLIENT_ERROR_BEACON_PATH,
      JSON.stringify({ kind: "chunk", route: "/world" }),
    );
    expect(chunkRecoveryScript()).not.toContain(CLIENT_ERROR_BEACON_PATH);
    expect(chunkRecoveryScript()).toContain("location.reload");
    expect(chunkRecoveryScript()).toContain("vite:preloadError");
  });
});
