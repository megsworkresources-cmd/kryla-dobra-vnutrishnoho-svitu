import { describe, expect, it } from "vitest";
import { compareSiteOrigins, originOf, singleOriginIn } from "../../scripts/site-origin-core.mjs";

const origin = "https://kryla-dobra-vnutrishnoho-svitu.vercel.app";

const agree = {
  app: { origin, problem: null },
  scripts: { origin, problem: null },
  database: { origin, problem: null },
};

describe("published origin agreement", () => {
  it("reduces a URL to its origin, ignoring path, trailing slash and host case", () => {
    expect(originOf(`${origin}/privacy/`)).toBe(origin);
    expect(originOf("HTTPS://Kryla-Dobra-Vnutrishnoho-Svitu.Vercel.App")).toBe(origin);
    expect(originOf(`${origin}:8443/`)).toBe(`${origin}:8443`);
    expect(originOf("not a url")).toBeNull();
    expect(originOf("mailto:someone@example.com")).toBeNull();
    expect(originOf("")).toBeNull();
  });

  it("finds the one origin in an app source or a stored function body", () => {
    expect(
      singleOriginIn(`export const SITE_URL = (v || "${origin}").replace(/\\/+$/, "");`),
    ).toEqual({ origin, problem: null });
    expect(singleOriginIn(`select '${origin}'::text`)).toEqual({ origin, problem: null });
    expect(singleOriginIn("select 'tykhe'::text").problem).toBe("names no absolute http(s) origin");
    expect(singleOriginIn(`select '${origin}', 'https://example.com'`).problem).toContain(
      "names 2 different origins",
    );
  });

  it("passes, and names the origin, when all three layers agree", () => {
    const verdict = compareSiteOrigins(agree);

    expect(verdict.ok).toBe(true);
    expect(verdict.line).toContain(origin);
    expect(verdict.line).toContain("deploy_site_url()");
  });

  it("fails and names every layer when one of them drifted", () => {
    const verdict = compareSiteOrigins({
      ...agree,
      database: { origin: "https://example.com", problem: null },
    });

    expect(verdict.ok).toBe(false);
    expect(verdict.problems.join(" ")).toContain(`src/content/site-url.ts names ${origin}`);
    expect(verdict.problems.join(" ")).toContain(`scripts/site-url.mjs names ${origin}`);
    expect(verdict.problems.join(" ")).toContain(
      "public.deploy_site_url() names https://example.com",
    );
    expect(verdict.problems.join(" ")).toContain("all three layers");
  });

  it("fails rather than skipping a layer it could not read", () => {
    const verdict = compareSiteOrigins({
      ...agree,
      database: {
        origin: null,
        problem: "could not be read through schema_snapshot() (HTTP 401)",
      },
    });

    expect(verdict.ok).toBe(false);
    expect(verdict.problems.join(" ")).toContain("public.deploy_site_url()");
    expect(verdict.problems.join(" ")).toContain("HTTP 401");
    expect(verdict.problems.join(" ")).toContain("were not compared");
  });

  it("fails when a layer has no origin at all", () => {
    const verdict = compareSiteOrigins({
      ...agree,
      app: { origin: null, problem: null },
    });

    expect(verdict.ok).toBe(false);
    expect(verdict.problems.join(" ")).toContain("src/content/site-url.ts");
  });
});
