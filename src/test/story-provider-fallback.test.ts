import { expect, it, vi } from "vitest";
const stream = vi.fn();
vi.mock("ai", () => ({
  streamText: (...args: unknown[]) => stream(...args),
  Output: { object: vi.fn() },
  NoObjectGeneratedError: { isInstance: () => false },
}));
import { generateStory } from "@/lib/story.server";

const choices = {
  who: "solomiya",
  place: "sky",
  feeling: "calm",
  age: "8-10",
  lang: "uk",
} as const;

const story = {
  title: "Тиха зоря",
  scenes: [{ text: "a" }, { text: "b" }, { text: "c" }, { text: "d" }],
  closing: "І стало тихо.",
};

it("falls back to the second provider after a retryable upstream failure", async () => {
  stream.mockReset();
  stream.mockImplementationOnce(() => {
    throw Object.assign(new Error("upstream"), { statusCode: 500 });
  });
  stream.mockImplementationOnce(() => ({ output: Promise.resolve(story) }));

  // The label must name the writer that produced it, not the first choice.
  await expect(generateStory(choices, "test-key")).resolves.toMatchObject({
    title: "Тиха зоря",
    writer: "openai",
  });
  expect(stream).toHaveBeenCalledTimes(2);
  expect(stream.mock.calls[0]?.[0].model).not.toBe(stream.mock.calls[1]?.[0].model);
});

it("stops after the second provider fails too", async () => {
  stream.mockReset();
  stream.mockImplementation(() => {
    throw Object.assign(new Error("upstream"), { statusCode: 503 });
  });

  await expect(generateStory(choices, "test-key")).rejects.toMatchObject({ status: 503 });
  expect(stream).toHaveBeenCalledTimes(2);
});

it("never returns screened output, and tries the other writer first", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  stream.mockReset();
  stream.mockImplementation(() => ({
    output: Promise.resolve({
      ...story,
      scenes: [{ text: "Вовк помер." }, ...story.scenes.slice(1)],
    }),
  }));

  await expect(generateStory(choices, "test-key")).rejects.toMatchObject({ status: 422 });
  expect(stream).toHaveBeenCalledTimes(2);
  // Only labels are logged; the unsafe sentence never is.
  for (const call of warn.mock.calls) expect(String(call[0])).not.toContain("помер");
  warn.mockRestore();
});
