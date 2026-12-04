import { Children, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LoginScreen } from "../app/auth/LoginScreen";

const { hooks, client } = vi.hoisted(() => ({
  hooks: { index: 0, state: [] as unknown[] },
  client: {
    signUp: { email: vi.fn() },
    signIn: { email: vi.fn() },
    emailOtp: { verifyEmail: vi.fn(), sendVerificationOtp: vi.fn() },
  },
}));

// Keep form handlers callable across renders in the Node test environment.
vi.mock("react", async (importOriginal) => ({
  ...await importOriginal<typeof import("react")>(),
  useState(initial: unknown) {
    const index = hooks.index++;
    if (!(index in hooks.state)) hooks.state[index] = initial;
    return [hooks.state[index], (value: unknown) => { hooks.state[index] = value; }];
  },
  useEffect: vi.fn(),
  useRef: (value: unknown) => ({ current: value }),
}));
vi.mock("../app/auth/client", () => ({ authClient: client }));

type InteractiveProps = {
  children?: ReactNode;
  onClick?: () => void | Promise<void>;
  onSubmit?: (event: { preventDefault(): void; currentTarget: Record<string, string> }) => Promise<void>;
};

const replace = vi.fn();
const credentials = { email: "t07-test-verification@example.com", password: "test-password" };

beforeEach(() => {
  hooks.state = [];
  vi.resetAllMocks();
  vi.stubGlobal("window", { location: { replace } });
  vi.stubGlobal("FormData", class {
    constructor(private readonly values: Record<string, string>) {}
    get(name: string) { return this.values[name]; }
  });
});
afterEach(() => vi.unstubAllGlobals());

function screen() {
  hooks.index = 0;
  return LoginScreen({ googleCallback: false, googleError: false });
}

function control(node: ReactNode, type: string, text?: string): InteractiveProps | undefined {
  if (!isValidElement<InteractiveProps>(node)) return;
  if (node.type === type && (text === undefined || node.props.children === text)) return node.props;
  return Children.toArray(node.props.children).map((child) => control(child, type, text)).find(Boolean);
}

async function submit(fields: Record<string, string>) {
  await control(screen(), "form")!.onSubmit!({ preventDefault() {}, currentTarget: fields });
}

it("verifies a signup, retries email sign-in if needed, and opens the diary", async () => {
  client.signUp.email.mockResolvedValue({ data: { user: {}, token: null }, error: null });
  client.emailOtp.verifyEmail.mockResolvedValue({ data: { status: true, token: null }, error: null });
  client.signIn.email.mockResolvedValue({ data: { token: "fixture" }, error: null });
  await control(screen(), "button", "가입")!.onClick!();
  await submit(credentials);

  const html = renderToStaticMarkup(screen());
  expect(html).toContain("이메일 인증");
  expect(html).toContain('autoComplete="one-time-code"');
  expect(html).toContain('pattern="[0-9]{6}"');
  expect(html).not.toContain(credentials.password);
  expect(replace).not.toHaveBeenCalled();
  await submit({ otp: "01234" });
  expect(client.emailOtp.verifyEmail).not.toHaveBeenCalled();

  await submit({ otp: "012345" });
  expect(client.emailOtp.verifyEmail).toHaveBeenCalledExactlyOnceWith({ email: credentials.email, otp: "012345" });
  expect(client.signIn.email).toHaveBeenCalledExactlyOnceWith(credentials);
  expect(replace).toHaveBeenCalledExactlyOnceWith("/");
});

it("offers the code form after unverified sign-in and handles wrong codes and resend", async () => {
  client.signIn.email.mockResolvedValue({ data: null, error: { code: "EMAIL_NOT_VERIFIED" } });
  client.emailOtp.verifyEmail
    .mockResolvedValueOnce({ data: null, error: { code: "INVALID_OTP" } })
    .mockResolvedValueOnce({ data: { status: true, token: "fixture" }, error: null });
  client.emailOtp.sendVerificationOtp.mockResolvedValue({ data: { success: true }, error: null });
  await submit(credentials);
  await submit({ otp: "123456" });
  expect(renderToStaticMarkup(screen())).toContain("인증 코드가 올바르지 않습니다.");

  await control(screen(), "button", "코드 다시 보내기")!.onClick!();
  expect(client.emailOtp.sendVerificationOtp).toHaveBeenCalledExactlyOnceWith({
    email: credentials.email, type: "email-verification",
  });
  expect(renderToStaticMarkup(screen())).toContain("인증 코드를 다시 보냈습니다.");

  await submit({ otp: "654321" });
  expect(replace).toHaveBeenCalledExactlyOnceWith("/");
  expect(client.signIn.email).toHaveBeenCalledTimes(1);
});

it("continues straight to the diary if sign-up already establishes a session", async () => {
  client.signUp.email.mockResolvedValue({ data: { user: {}, token: "fixture" }, error: null });
  await control(screen(), "button", "가입")!.onClick!();
  await submit(credentials);
  expect(replace).toHaveBeenCalledExactlyOnceWith("/");
  expect(client.emailOtp.verifyEmail).not.toHaveBeenCalled();
});
