export function authErrorMessage(mode: "login" | "signup" | "google" | "logout", code?: string) {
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
    case "google":
      return "Google 로그인에 실패했습니다. 다시 시도해 주세요.";
    case "logout":
      return "로그아웃하지 못했습니다. 다시 시도해 주세요.";
  }
}
