import { expect, it } from "vitest";
import { DELETE_FAILED_MESSAGE, DELETE_REQUEST_BODY, canConfirmDelete, deleteResultMessage } from "../lib/ui/account-delete";

it("enables confirm only for the exact word", () => {
  expect(canConfirmDelete("삭제")).toBe(true);
  expect(canConfirmDelete(" 삭제 ")).toBe(true);
  for (const bad of ["", "삭", "삭제하기", "delete", "삭 제"]) expect(canConfirmDelete(bad)).toBe(false);
});

it("sends the phrase the server expects", () => {
  expect(DELETE_REQUEST_BODY).toEqual({ confirm: "delete my account" });
});

it("maps the result to a panel message or null", () => {
  expect(deleteResultMessage({ ok: true })).toBeNull();
  expect(deleteResultMessage({ ok: false, message: "로그인이 필요합니다." })).toBe("로그인이 필요합니다.");
  expect(deleteResultMessage({ ok: false })).toBe(DELETE_FAILED_MESSAGE);
});
