import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Route as LoginRoute } from "@/routes/caregiver-login";
import { supabase } from "@/integrations/supabase/client";

/**
 * A CAPTCHA only protects anything if the token actually reaches Supabase and the
 * form refuses to send mail without one. The widget module is mocked so these tests
 * never touch the network: `solve` decides whether it hands the form a token.
 */
const mocks = vi.hoisted(() => ({ navigate: vi.fn(), solve: { value: false } }));

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-router")>();
  return { ...actual, useNavigate: () => mocks.navigate };
});
vi.mock("@/components/Scene", () => ({
  Scene: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Btn: ({ children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) => (
    <button {...props}>{children}</button>
  ),
}));
vi.mock("@/lib/i18n", () => ({ useT: () => (text: string) => text }));
vi.mock("@/lib/turnstile", () => ({ turnstileSiteKey: () => "test-site-key" }));
vi.mock("@/components/Turnstile", async () => {
  const React = await import("react");
  return {
    Turnstile: ({ label, onToken }: { label: string; onToken: (token: string) => void }) => {
      React.useEffect(() => {
        if (mocks.solve.value) onToken("captcha-token");
      }, [onToken]);
      return React.createElement("div", { "aria-label": label });
    },
  };
});
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getUser: vi.fn(),
      signInWithPassword: vi.fn(),
      signUp: vi.fn(),
      resetPasswordForEmail: vi.fn(),
      resend: vi.fn(),
      updateUser: vi.fn(),
    },
  },
}));

const Login = LoginRoute.options.component!;
const auth = vi.mocked(supabase.auth, true);

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(LoginRoute, "useSearch").mockReturnValue({ redirect: "/parents" });
  vi.mocked(auth.getUser).mockResolvedValue({ data: { user: null }, error: null } as never);
  mocks.solve.value = false;
  window.location.hash = "";
  sessionStorage.clear();
});

afterEach(cleanup);

async function openSignup(email = "adult@example.com", password = "password1234") {
  fireEvent.click(screen.getByRole("button", { name: "Створити акаунт" }));
  fireEvent.change(screen.getByLabelText("Електронна пошта дорослого"), {
    target: { value: email },
  });
  fireEvent.change(screen.getByLabelText("Пароль"), { target: { value: password } });
}

describe("caregiver CAPTCHA", () => {
  it("shows the security check on the forms that send email", () => {
    render(<Login />);
    expect(screen.queryByLabelText("Перевірка безпеки")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Створити акаунт" }));
    expect(screen.getByLabelText("Перевірка безпеки")).toBeInTheDocument();
  });

  it("refuses to create an account until the check is solved", async () => {
    render(<Login />);
    await openSignup();
    fireEvent.click(screen.getByRole("button", { name: "Створити акаунт" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Дочекайтеся перевірки безпеки");
    expect(auth.signUp).not.toHaveBeenCalled();
  });

  it("sends the solved token when creating an account", async () => {
    vi.mocked(auth.signUp).mockResolvedValue({ error: null } as never);
    mocks.solve.value = true;
    render(<Login />);
    await openSignup();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Створити акаунт" }));
    });
    expect(auth.signUp).toHaveBeenCalledWith({
      email: "adult@example.com",
      password: "password1234",
      options: {
        emailRedirectTo: `${window.location.origin}/caregiver-login?redirect=%2Fparents`,
        captchaToken: "captcha-token",
      },
    });
  });

  it("sends the solved token when requesting a recovery email", async () => {
    vi.mocked(auth.resetPasswordForEmail).mockResolvedValue({ error: null } as never);
    mocks.solve.value = true;
    render(<Login />);
    fireEvent.click(screen.getByRole("button", { name: "Забули пароль?" }));
    fireEvent.change(screen.getByLabelText("Електронна пошта дорослого"), {
      target: { value: "adult@example.com" },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Надіслати лист" }));
    });
    expect(auth.resetPasswordForEmail).toHaveBeenCalledWith("adult@example.com", {
      redirectTo: `${window.location.origin}/reset-password`,
      captchaToken: "captcha-token",
    });
  });

  it("refuses a recovery request without a solved check", async () => {
    render(<Login />);
    fireEvent.click(screen.getByRole("button", { name: "Забули пароль?" }));
    fireEvent.change(screen.getByLabelText("Електронна пошта дорослого"), {
      target: { value: "adult@example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Надіслати лист" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Дочекайтеся перевірки безпеки");
    expect(auth.resetPasswordForEmail).not.toHaveBeenCalled();
  });

  it("leaves sign-in alone: it cannot carry a token", async () => {
    vi.mocked(auth.signInWithPassword).mockResolvedValue({ error: null } as never);
    render(<Login />);
    fireEvent.change(screen.getByLabelText("Електронна пошта дорослого"), {
      target: { value: "adult@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Пароль"), { target: { value: "password1234" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Увійти" }));
    });
    expect(auth.signInWithPassword).toHaveBeenCalledWith({
      email: "adult@example.com",
      password: "password1234",
    });
    expect(mocks.navigate).toHaveBeenCalledWith({ to: "/parents", replace: true });
  });
});
