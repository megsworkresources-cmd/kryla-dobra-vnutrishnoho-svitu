import { describe, expect, it, vi } from "vitest";
import { isPreviewDeployment } from "@/lib/pwa-register";

describe("hosts where the offline worker stays away", () => {
  it("keeps the worker on the published production host", () => {
    expect(isPreviewDeployment("kryla-dobra-vnutrishnoho-svitu.vercel.app")).toBe(false);
  });

  it("refuses a Vercel preview, which would keep serving its previous build offline", () => {
    expect(
      isPreviewDeployment("kryla-dobra-vnutrishnoho-svitu-2qc3049x7-shiftedtone.vercel.app"),
    ).toBe(true);
    expect(
      isPreviewDeployment(
        "kryla-dobra-vnutrishnoho-svitu-git-freebuff-895504-shiftedtone.vercel.app",
      ),
    ).toBe(true);
  });

  it("loads with a malformed site URL and still refuses every Vercel preview", async () => {
    vi.stubEnv("VITE_SITE_URL", "not a url");
    vi.resetModules();
    try {
      const module: typeof import("@/lib/pwa-register") = await import("@/lib/pwa-register");
      expect(
        module.isPreviewDeployment(
          "kryla-dobra-vnutrishnoho-svitu-2qc3049x7-shiftedtone.vercel.app",
        ),
      ).toBe(true);
      expect(module.isPreviewDeployment("example.org")).toBe(false);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
