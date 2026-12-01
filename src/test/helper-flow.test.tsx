import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Helper } from "@/activities/helper";
import { askHelper } from "@/lib/suggest.functions";

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getSession: () =>
        Promise.resolve({
          data: {
            session: (globalThis as { __noSession?: boolean }).__noSession ? null : { user: {} },
          },
        }),
    },
  },
}));
vi.mock("@/lib/suggest.functions", () => ({ askHelper: vi.fn() }));
const { reportAiAnswer } = vi.hoisted(() => ({ reportAiAnswer: vi.fn() }));
vi.mock("@/lib/account.functions", () => ({ reportAiAnswer }));
vi.mock("@/lib/audio", () => ({ sfx: vi.fn() }));
vi.mock("@/components/Character", () => ({ CharacterSay: () => null }));
vi.mock("@/components/StoryPreview", () => ({ StoryPreview: () => null }));
vi.mock("@/components/Scene", () => ({
  Scene: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Btn: ({ children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) => (
    <button {...props}>{children}</button>
  ),
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => () => ({}),
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
  useNavigate: () => vi.fn(),
}));

beforeEach(() => {
  vi.mocked(askHelper).mockReset();
  reportAiAnswer.mockReset();
  reportAiAnswer.mockResolvedValue({ ok: true });
});
afterEach(cleanup);

it("shows a useful validation error instead of sending a one-character request", () => {
  render(<Helper />);
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "я" } });
  fireEvent.click(screen.getByRole("button", { name: "Підказати вправу" }));
  expect(screen.getByRole("alert")).toHaveTextContent("Додай ще хоча б одну літеру");
  expect(askHelper).not.toHaveBeenCalled();
});

it("answers from the app instead of dead-ending when the request fails", async () => {
  vi.mocked(askHelper).mockRejectedValue(new Error("offline"));
  render(<Helper />);
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "мені сумно" } });
  fireEvent.click(screen.getByRole("button", { name: "Підказати вправу" }));
  expect(await screen.findByText(/Підібрано в застосунку/)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Розказати ще раз" }));
  expect(screen.getByRole("button", { name: "Підказати вправу" })).toBeEnabled();
});

it("disables quick choices while one request is in flight", async () => {
  let rejectRequest: (reason: Error) => void = () => undefined;
  vi.mocked(askHelper).mockImplementation(
    () =>
      new Promise((_, reject) => {
        rejectRequest = reject;
      }),
  );
  render(<Helper />);
  fireEvent.click(screen.getByRole("button", { name: "я сумую" }));
  await vi.waitFor(() => expect(askHelper).toHaveBeenCalledTimes(1));
  const other = screen.getByRole("button", { name: "мені страшно" });
  expect(other).toBeDisabled();
  fireEvent.click(other);
  expect(askHelper).toHaveBeenCalledTimes(1);
  rejectRequest(new Error("offline"));
  expect(await screen.findByText(/Підібрано в застосунку/)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Розказати ще раз" }));
  expect(screen.getByRole("button", { name: "мені страшно" })).toBeEnabled();
});

it("answers locally while signed out instead of asking a child to sign in", async () => {
  (globalThis as { __noSession?: boolean }).__noSession = true;
  render(<Helper />);
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "мені сумно" } });
  fireEvent.click(screen.getByRole("button", { name: "Підказати вправу" }));
  expect(await screen.findByText(/Підібрано в застосунку/)).toBeVisible();
  expect(askHelper).not.toHaveBeenCalled();
  (globalThis as { __noSession?: boolean }).__noSession = false;
});

it("uses the server answer when the helper is available", async () => {
  vi.mocked(askHelper).mockResolvedValue({
    ok: true,
    suggestion: {
      activity: "sky-rain",
      guide: "solomiya",
      mood: "listen",
      feeling: "сум",
      reply: "Модель відповіла тепло.",
      why: "Тому що так.",
    },
  });
  render(<Helper />);
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "мені сумно" } });
  fireEvent.click(screen.getByRole("button", { name: "Підказати вправу" }));
  expect(await screen.findByText(/Чому це може допомогти/)).toBeVisible();
  expect(screen.getByText(/Тому що так\./)).toBeVisible();
  expect(screen.queryByText(/Підібрано в застосунку/)).toBeNull();
});

it("reports the model's answer for review without the child's words", async () => {
  vi.mocked(askHelper).mockResolvedValue({
    ok: true,
    suggestion: {
      activity: "clouds-anchor",
      guide: "solomiya",
      mood: "calm",
      feeling: "сум через сварку з татом",
      reply: "Спробуй подихати разом із хмаринкою.",
      why: "Повільне дихання допомагає заспокоїтися.",
    },
  });
  render(<Helper />);
  fireEvent.change(screen.getByRole("textbox"), {
    target: { value: "мені сумно, бо тато кричить" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Підказати вправу" }));
  fireEvent.click(await screen.findByRole("button", { name: /повідомити про погану/ }));
  await vi.waitFor(() => expect(reportAiAnswer).toHaveBeenCalledTimes(1));
  const { content } = reportAiAnswer.mock.calls[0]?.[0].data as { content: string };
  expect(content).toContain("activity:clouds-anchor guide:solomiya");
  expect(content).toContain("Спробуй подихати разом із хмаринкою.");
  expect(content).toContain("Повільне дихання допомагає заспокоїтися.");
  expect(content).not.toContain("тато");
  expect(content).not.toContain("сварку");
});

it("keeps the child's words out of the report when the model repeats them", async () => {
  vi.mocked(askHelper).mockResolvedValue({
    ok: true,
    suggestion: {
      activity: "clouds-anchor",
      guide: "solomiya",
      mood: "calm",
      feeling: "сум через сварку з татом",
      reply: "Ти написала: «мені сумно, бо тато кричить». Подихаймо разом.",
      why: "Повільне дихання допомагає заспокоїтися.",
    },
  });
  render(<Helper />);
  fireEvent.change(screen.getByRole("textbox"), {
    target: { value: "мені сумно, бо тато кричить" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Підказати вправу" }));
  fireEvent.click(await screen.findByRole("button", { name: /повідомити про погану/ }));
  await vi.waitFor(() => expect(reportAiAnswer).toHaveBeenCalledTimes(1));
  const { content } = reportAiAnswer.mock.calls[0]?.[0].data as { content: string };
  expect(content).toContain("activity:clouds-anchor guide:solomiya");
  expect(content).toContain("[…]");
  expect(content).toContain("Подихаймо разом.");
  expect(content).not.toContain("тато");
  expect(content).not.toContain("кричить");
});
