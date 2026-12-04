import { OWNER_A } from "./helpers/owners";
import { describe, expect, it, vi } from "vitest";
import { applyChanges } from "../db/changes";
import type { SqlClient } from "../db/client";
import type { Change, EntryFields } from "../lib/changes";

const now = new Date("2026-11-30T03:00:00Z");
const boss: EntryFields = {
  kind: "boss", title: "스우", cycle: "weekly", minutes: 10, partySize: 1,
  rewardMeso: 100, doping: "base", memo: "", targetCount: 1,
};

describe("applyChanges validation messages", () => {
  it.each([
    [{ title: "" }, "이름은 1~100자로 입력하세요"],
    [{ minutes: 10001 }, "시간은 1~10000분 사이의 정수로 입력하세요"],
    [{ doping: "가".repeat(101) }, "도핑은 1~100자로 입력하세요"],
    [{ memo: "😀".repeat(501) }, "메모는 500자까지입니다"],
    [{ rewardMeso: -1 }, "보상은 0~9,007,199,254,740,991 메소 사이로 입력하세요"],
    [{ partySize: 0 }, "파티 인원은 1~99명 사이의 정수로 입력하세요"],
    [{ targetCount: 0 }, "목표 횟수는 1~1000 사이의 정수로 입력하세요"],
    [{ targetCount: undefined }, "목표 횟수를 입력하세요."],
  ] as const)("reports the failed field for %j", async (patch, message) => {
    const sql = Object.assign(vi.fn<SqlClient>(), {
      query: vi.fn<SqlClient["query"]>(),
      transaction: vi.fn<SqlClient["transaction"]>(),
    });
    const change: Change = {
      op: "entry.add", tempId: "draft", characterId: "1",
      fields: { ...boss, ...patch } as EntryFields,
    };
    await expect(applyChanges(sql, OWNER_A, [change], now)).resolves.toEqual({
      results: [{ index: 0, ok: false, message }],
    });
    expect(sql).not.toHaveBeenCalled();
    expect(sql.query).not.toHaveBeenCalled();
    expect(sql.transaction).not.toHaveBeenCalled();
  });

  it("validates entry order owners and reports unresolved character dependencies without SQL", async () => {
    const sql = Object.assign(vi.fn<SqlClient>(), {
      query: vi.fn<SqlClient["query"]>(),
      transaction: vi.fn<SqlClient["transaction"]>(),
    });
    await expect(applyChanges(sql, OWNER_A, [
      { op: "character.add", tempId: "failed-owner", name: "", color: null },
      { op: "entries.order", characterId: "failed-owner", rootIds: [] },
      { op: "entries.order", characterId: "unknown-owner", rootIds: [] },
      { op: "entries.order", characterId: "0", rootIds: [] },
    ], now)).resolves.toEqual({
      results: [
        { index: 0, ok: false, message: "캐릭터 이름은 1~30자로 입력하세요" },
        { index: 1, ok: false, message: "먼저 추가해야 하는 항목이 반영되지 않았습니다." },
        { index: 2, ok: false, message: "먼저 추가해야 하는 항목이 반영되지 않았습니다." },
        { index: 3, ok: false, message: "캐릭터를 확인하세요" },
      ],
    });
    expect(sql).not.toHaveBeenCalled();
  });
});
