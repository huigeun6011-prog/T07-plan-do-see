import { expect, it } from "vitest";
import { authErrorMessage, verificationErrorMessage } from "../lib/ui/auth-errors";

it("uses the same message for a wrong password and an unknown email", () => {
  const wrongPassword = authErrorMessage("login", "INVALID_EMAIL_OR_PASSWORD");
  expect(wrongPassword).toBe("이메일 또는 비밀번호를 확인해 주세요.");
  expect(authErrorMessage("login", "USER_NOT_FOUND")).toBe(wrongPassword);
  expect(authErrorMessage("login", "INVALID_PASSWORD")).toBe(wrongPassword);
});

it.each(["USER_ALREADY_EXISTS", "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL"])(
  "explains duplicate sign-up (%s)",
  (code) => expect(authErrorMessage("signup", code)).toBe("이미 가입된 이메일입니다."),
);

it.each([
  ["INVALID_OTP", "인증 코드가 올바르지 않습니다."],
  ["OTP_EXPIRED", "인증 코드가 만료되었습니다. 코드를 다시 보내 주세요."],
  ["TOO_MANY_ATTEMPTS", "시도 횟수를 초과했습니다. 새 코드를 요청해 주세요."],
])("explains verification error %s", (code, message) => {
  expect(verificationErrorMessage("verify", code)).toBe(message);
});

it("explains rate limits and uses a generic message for other resend failures", () => {
  expect(verificationErrorMessage("resend", undefined, 429)).toBe("요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.");
  expect(verificationErrorMessage("resend", "internal details")).toBe("코드를 보내지 못했습니다. 다시 시도해 주세요.");
});
