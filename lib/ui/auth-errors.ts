export function authErrorMessage(mode: "login" | "signup" | "logout", code?: string) {
  switch (mode) {
    case "login":
      return "이메일 또는 비밀번호를 확인해 주세요.";
    case "signup":
      switch (code) {
        case "USER_ALREADY_EXISTS":
        case "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL":
          return "이미 가입된 이메일입니다.";
        case "PASSWORD_TOO_SHORT":
          return "비밀번호는 8자 이상 입력해 주세요.";
        default:
          return "가입하지 못했습니다. 다시 시도해 주세요.";
      }
    case "logout":
      return "로그아웃하지 못했습니다. 다시 시도해 주세요.";
  }
}

export function verificationErrorMessage(action: "verify" | "resend", code?: string, status?: number) {
  if (status === 429) return "요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.";
  switch (code) {
    case "INVALID_OTP":
      return "인증 코드가 올바르지 않습니다.";
    case "OTP_EXPIRED":
      return "인증 코드가 만료되었습니다. 코드를 다시 보내 주세요.";
    case "TOO_MANY_ATTEMPTS":
      return "시도 횟수를 초과했습니다. 새 코드를 요청해 주세요.";
    default:
      return action === "verify"
        ? "인증하지 못했습니다. 다시 시도해 주세요."
        : "코드를 보내지 못했습니다. 다시 시도해 주세요.";
  }
}

export function passwordResetMessage(action: "sent" | "resent" | "success" | "error", code?: string, status?: number) {
  const sent = "메일이 등록된 주소라면 코드를 보냈습니다.";
  switch (action) {
    case "sent":
      return sent;
    case "resent":
      return `코드를 다시 요청했습니다. ${sent}`;
    case "success":
      return "비밀번호를 변경했습니다. 새 비밀번호로 로그인해 주세요.";
    case "error":
      switch (code) {
        case "INVALID_OTP":
        case "USER_NOT_FOUND":
          return "인증 코드가 올바르지 않습니다.";
        case "OTP_EXPIRED":
          return "인증 코드가 만료되었습니다. 코드를 다시 보내 주세요.";
        case "TOO_MANY_ATTEMPTS":
          return "시도 횟수를 초과했습니다. 새 코드를 요청해 주세요.";
        case "PASSWORD_TOO_SHORT":
          return "비밀번호는 8자 이상 입력해 주세요.";
        default:
          return status === 429
            ? "요청이 너무 많습니다. 잠시 후 다시 시도해 주세요."
            : "비밀번호를 변경하지 못했습니다. 다시 시도해 주세요.";
      }
  }
}
