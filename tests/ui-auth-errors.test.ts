import { expect, it } from "vitest";
import { authErrorMessage } from "../lib/ui/auth-errors";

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
