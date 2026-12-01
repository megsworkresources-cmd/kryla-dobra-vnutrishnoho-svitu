import { describe, expect, it, vi } from "vitest";
import { createTakeoverReloader } from "@/lib/pwa-register";

describe("a new deploy reaching an open app", () => {
  it("reloads once when a new worker takes over an already-controlled page", () => {
    const reload = vi.fn();
    const onControllerChange = createTakeoverReloader({ hadController: true, reload });

    expect(onControllerChange()).toBe(true);
    expect(onControllerChange()).toBe(false);

    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("does not reload on a first install, which has no older stylesheet to replace", () => {
    const reload = vi.fn();
    const onControllerChange = createTakeoverReloader({ hadController: false, reload });

    expect(onControllerChange()).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
});
