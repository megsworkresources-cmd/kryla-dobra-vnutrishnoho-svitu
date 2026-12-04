import { describe, expect, it, vi } from "vitest";
import { handleClientErrorPost, readClientErrorReport } from "@/lib/client-errors.server";
import { SITE_URL } from "@/content/site-url";

const SITE = SITE_URL;

function beacon(body: string, headers: Record<string, string> = {}) {
  return new Request(`${SITE}/client-errors`, {
    method: "POST",
    headers: {
      origin: SITE,
      "sec-fetch-site": "same-origin",
      "content-type": "application/json",
      ...headers,
    },
    body,
  });
}

function okFetch() {
  return vi.fn(async () => new Response(null, { status: 204 }));
}

const deps = (fetchImpl: ReturnType<typeof okFetch>) => ({
  supabaseUrl: "https://project.supabase.co",
  key: "publishable-key",
  fetchImpl: fetchImpl as unknown as typeof fetch,
  vercelEnv: "production",
});

describe("the client error beacon route", () => {
  it("writes one kind and one route through the definer function", async () => {
    const fetchImpl = okFetch();
    const response = await handleClientErrorPost(
      beacon('{"kind":"chunk","route":"/world"}'),
      deps(fetchImpl),
    );

    expect(response.status).toBe(204);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://project.supabase.co/rest/v1/rpc/record_client_error");
    expect(JSON.parse(String(init.body))).toEqual({ p_kind: "chunk", p_route: "/world" });
  });

  it("never carries child text into the database", async () => {
    const fetchImpl = okFetch();
    await handleClientErrorPost(
      beacon('{"kind":"render","route":"/helper/Моя казка"}'),
      deps(fetchImpl),
    );

    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    const sent = String(init.body);
    expect(sent).toBe('{"p_kind":"render","p_route":"/"}');
    expect(sent).not.toContain("Моя");
  });

  it("refuses a payload with anything more than the two keys", async () => {
    const fetchImpl = okFetch();
    const response = await handleClientErrorPost(
      beacon('{"kind":"chunk","route":"/world","text":"hi"}'),
      deps(fetchImpl),
    );

    expect(response.status).toBe(400);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("refuses an unknown kind and an oversized body", async () => {
    expect(readClientErrorReport('{"kind":"other","route":"/world"}')).toBeNull();
    expect(
      readClientErrorReport(JSON.stringify({ kind: "chunk", route: `/${"a".repeat(600)}` })),
    ).toBeNull();
  });

  it("ignores another origin", async () => {
    const fetchImpl = okFetch();
    const response = await handleClientErrorPost(
      beacon('{"kind":"chunk","route":"/world"}', {
        origin: "https://evil.test",
        "sec-fetch-site": "cross-site",
      }),
      deps(fetchImpl),
    );

    expect(response.status).toBe(403);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("does not count a preview deployment", async () => {
    const fetchImpl = okFetch();
    const response = await handleClientErrorPost(beacon('{"kind":"chunk","route":"/world"}'), {
      ...deps(fetchImpl),
      vercelEnv: "preview",
    });

    expect(response.status).toBe(204);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("stays quiet when the database cannot be reached", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const fetchImpl = vi.fn(async () => {
      throw new Error("offline");
    });

    const response = await handleClientErrorPost(
      beacon('{"kind":"render","route":"/story"}'),
      deps(fetchImpl as unknown as ReturnType<typeof okFetch>),
    );

    expect(response.status).toBe(204);
    warn.mockRestore();
  });
});
