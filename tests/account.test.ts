import { expect, it, vi } from "vitest";
import { deleteOwnerData } from "../db/account";
import type { SqlClient } from "../db/client";
import { OWNER_A } from "./helpers/owners";

const tables = [
  ["run_record", "owner_id", "run_record"],
  ["plan_pick", "owner_id", "plan_pick"],
  ["todo", "owner_id", "todo"],
  ["plan", "owner_id", "plan"],
  ["entry", "owner_id", "entry"],
  ["game_character", "owner_id", "game_character"],
  ["neon_auth.session", '"userId"::text', "auth_session"],
  ["neon_auth.account", '"userId"::text', "auth_account"],
  ["neon_auth.member", '"userId"::text', "auth_member"],
  ["neon_auth.invitation", '"inviterId"::text', "auth_invitation"],
  ['neon_auth."user"', "id::text", "auth_user"],
] as const;

it.each([true, false])("batches owner-filtered deletes in dependency order (auth exists: %s)", async (hasAuth) => {
  const tx = vi.fn((strings: TemplateStringsArray, ...values: unknown[]) => ({ strings, values }));
  const transaction = vi.fn(async (batch: (query: typeof tx) => unknown[]) =>
    batch(tx).map((_, index) => [{ count: index + 1 }]),
  );
  const sql = Object.assign(vi.fn().mockResolvedValue([{ has_auth: hasAuth }]), {
    query: vi.fn(), transaction,
  }) as unknown as SqlClient;

  const deleted = await deleteOwnerData(sql, OWNER_A);

  expect(sql).toHaveBeenCalledExactlyOnceWith(expect.arrayContaining([
    expect.stringContaining(`to_regclass('neon_auth."user"')`),
  ]));
  expect(sql.query).not.toHaveBeenCalled();
  expect(transaction).toHaveBeenCalledOnce();
  const executed = hasAuth ? tables : tables.slice(0, 6);
  expect(tx.mock.calls.map(([strings, ...values]) => [strings.join("$1").replace(/\s+/g, " "), values]))
    .toEqual(executed.map(([table, column]) => [
      `WITH deleted AS (DELETE FROM ${table} WHERE ${column} = $1 RETURNING 1) SELECT count(*)::int AS count FROM deleted`,
      [OWNER_A],
    ]));
  expect(deleted).toEqual(Object.fromEntries(tables.map(([, , key], index) =>
    [key, index < executed.length ? index + 1 : 0],
  )));
});
