import { Children, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LoginScreen } from "../app/auth/LoginScreen";

const { hooks, client } = vi.hoisted(() => ({
  hooks: { index: 0, state: [] as unknown[] },
  client: {
    signUp: { email: vi.fn() },
    signIn: { email: vi.fn() },
    emailOtp: {
      verifyEmail: vi.fn(), sendVerificationOtp: vi.fn(),
      requestPasswordReset: vi.fn(), resetPassword: vi.fn(),
    },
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
  return LoginScreen();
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

it("requests and resends a reset code, changes the password, and returns to login", async () => {
  client.emailOtp.requestPasswordReset.mockResolvedValue({ data: { success: true }, error: null });
  client.emailOtp.resetPassword
    .mockResolvedValueOnce({ data: null, error: { code: "INVALID_OTP" } })
    .mockResolvedValueOnce({ data: { success: true }, error: null });

  await control(screen(), "button", "비밀번호를 잊으셨나요?")!.onClick!();
  expect(renderToStaticMarkup(screen())).toContain("코드 보내기");
  await submit({ email: ` ${credentials.email} ` });
  const html = renderToStaticMarkup(screen());
  expect(html).toContain("메일이 등록된 주소라면 코드를 보냈습니다.");
  expect(html).toContain('pattern="[0-9]{6}"');
  expect(html).toContain('minLength="8"');

  await submit({ otp: "01234", password: credentials.password });
  expect(renderToStaticMarkup(screen())).toContain("6자리 숫자를 입력해 주세요.");
  await submit({ otp: "012345", password: "short" });
  expect(renderToStaticMarkup(screen())).toContain("비밀번호는 8자 이상 입력해 주세요.");
  expect(client.emailOtp.resetPassword).not.toHaveBeenCalled();

  await submit({ otp: "012345", password: credentials.password });
  expect(renderToStaticMarkup(screen())).toContain("인증 코드가 올바르지 않습니다.");
  await control(screen(), "button", "코드 다시 보내기")!.onClick!();
  expect(client.emailOtp.requestPasswordReset.mock.calls).toEqual([
    [{ email: credentials.email }], [{ email: credentials.email }],
  ]);
  expect(renderToStaticMarkup(screen())).toContain("코드를 다시 요청했습니다. 메일이 등록된 주소라면 코드를 보냈습니다.");

  await submit({ otp: "654321", password: credentials.password });
  expect(client.emailOtp.resetPassword).toHaveBeenLastCalledWith({ ...credentials, otp: "654321" });
  expect(renderToStaticMarkup(screen())).toContain("비밀번호를 변경했습니다. 새 비밀번호로 로그인해 주세요.");
  expect(renderToStaticMarkup(screen())).toContain('autoComplete="current-password"');
  expect(client.signIn.email).not.toHaveBeenCalled();
  expect(replace).not.toHaveBeenCalled();
});

it.each(["denied", "unavailable"])("keeps the same reset request notice when the SDK is %s", async (outcome) => {
  if (outcome === "denied") {
    client.emailOtp.requestPasswordReset.mockResolvedValue({ data: null, error: { code: "USER_NOT_FOUND" } });
  } else {
    client.emailOtp.requestPasswordReset.mockRejectedValue(new Error("fixture"));
  }
  await control(screen(), "button", "비밀번호를 잊으셨나요?")!.onClick!();
  await submit({ email: credentials.email });
  const html = renderToStaticMarkup(screen());
  expect(html).toContain("메일이 등록된 주소라면 코드를 보냈습니다.");
  expect(html).toContain('name="otp"');
  expect(html).not.toContain('role="alert"');
});
