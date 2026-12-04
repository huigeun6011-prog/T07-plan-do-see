/// <reference types="vite/client" />

import { expect, it } from "vitest";

import ts from "typescript";
import { databaseModules, matrix } from "./helpers/owner-matrix";

const unowned = {
  client: ["connectDatabase", "violatesConstraint"],
  entries: ["serializeEntry"],
  "entry-limits": ["CURRENT_WEEKLY_BOSS_SQL", "weeklyBossCharacter", "bossSlotRequests", "bossLimitError"],
  export: ["exportErrorResponse"],
  owner: ["asOwner"],
  ping: ["listNotes", "insertNote"],
  plans: ["serializePlan"],
  runs: ["LOCKED_RUN_MESSAGE"],
  todos: ["TODO_SCOPE_PREDICATES", "serializeTodo"],
};

const ownedSql = { "entry-limits": ["BOSS_OVERFLOW_SQL"], retro: ["RETRO_TOTALS_SQL"] };
const dbSources = import.meta.glob<string>("../db/*.ts", { eager: true, query: "?raw", import: "default" });
const ownedTable = /\b(?:from|join|update|into)\s+(?:public\.)?(?:game_character|entry|plan|todo|plan_pick|run_record|todo_state)\b/i;
// The migration intentionally spans owners and has its own guarded database tests.
const migration = { claim: ["claim", "ClaimError"] };

it("accounts for every runtime export from the database modules", () => {
  const actual = Object.entries(databaseModules).flatMap(([path, module]) => {
    const name = path.slice("../../db/".length, -".ts".length);
    return Object.keys(module as object).map((key) => `${name}.${key}`);
  });
  const expected = [matrix, ownedSql, unowned, migration].flatMap((group) =>

    Object.entries(group).flatMap(([module, members]) => members.map((name) => `${module}.${name}`)),
  );
  expect(actual.sort()).toEqual(expected.sort());
});

it("requires a database client and OwnerId as the first two parameters of each owned export", () => {
  for (const [module, names] of Object.entries(matrix)) {
    const file = newSource(`../db/${module}.ts`);
    for (const name of names) {
      const declaration = file.statements.find((node): node is ts.FunctionDeclaration =>
        ts.isFunctionDeclaration(node) && node.name?.text === name,
      );
      expect(declaration, `${module}.${name}`).toBeDefined();
      const [client, owner] = declaration!.parameters;
      expect(client?.type?.getText(file), `${module}.${name} client`)
        .toMatch(/^(SqlClient|Transaction|NeonQueryFunctionInTransaction<false, false>)$/);
      expect(owner?.name.getText(file), `${module}.${name} second parameter`).toBe("owner");
      expect(owner?.type?.getText(file), `${module}.${name} owner type`).toBe("OwnerId");
      expect(owner?.questionToken, `${module}.${name} must require owner`).toBeUndefined();
      expect(owner?.initializer, `${module}.${name} must require owner`).toBeUndefined();
    }
  }
});

it("mentions owner_id in SQL literals that touch an owned relation", () => {
  const missing: string[] = [];
  for (const path of Object.keys(dbSources)) {
    const file = newSource(path);
    function visit(node: ts.Node) {
      if (ts.isTemplateLiteral(node) || ts.isStringLiteral(node)) {
        const sql = ts.isTemplateExpression(node)
          ? [node.head.text, ...node.templateSpans.map(({ literal }) => literal.text)].join(" ")
          : node.text;
        if (ownedTable.test(sql) && !/\bowner_id\b/i.test(sql)) {
          const { line } = file.getLineAndCharacterOfPosition(node.getStart(file));
          missing.push(`${path}:${line + 1}`);
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(file);
  }
  expect(missing).toEqual([]);
});

function newSource(path: string) {
  return ts.createSourceFile(path, dbSources[path], ts.ScriptTarget.Latest, true);
}
