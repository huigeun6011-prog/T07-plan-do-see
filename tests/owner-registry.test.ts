/// <reference types="vite/client" />

import { expect, it } from "vitest";

// Every owned export is exercised by the two-owner matrix in owner-access.test.ts.
const matrix = {
  changes: ["applyChanges"],
  characters: [
    "createCharacter", "listCharacters", "getCharacter", "renameCharacter",
    "setCharacterOrder", "setCharacterColor", "hideCharacter",
  ],
  "day-plan": ["confirmDayPlan", "reviseDayPlan", "getDayPlan", "getDayPlanHistory", "setPickMissReason"],
  entries: ["createEntry", "editEntry", "deleteEntry", "getActiveEntry", "setEntryOrder", "listEntries", "getEntryHistory"],
  "entry-limits": ["BOSS_OVERFLOW_SQL", "checkBossSlots", "lockBossCharacters"],
  export: ["buildExport", "buildResponse"],
  improvement: ["saveImprovement", "getImprovement", "removeImprovement", "listPlansNeedingRetro"],
  plans: [
    "ensurePeriodPlan", "generateTodos", "ensureCurrentPlans", "createEventPlan",
    "editPlan", "getPlan", "getPlanHistory", "listPlans",
  ],
  register: ["loadRegistration", "reorderEntries", "reorderOwnerEntries", "reorderCharacters", "commitEntryLines"],
  "registration-sync": ["lockRegistrationTodos", "syncRecurringTodos"],
  retro: ["RETRO_TOTALS_SQL", "getRetroEvidence", "getRetro", "getRetroByGroup", "listRetroHistory", "getOverview"],
  runs: [
    "completeTodo", "uncompleteTodo", "setRunMinutes", "setRunTimes",
    "setRunDetails", "deleteRun", "listRuns", "setMissReason",
  ],
  todos: ["createTodo", "getTodo", "updateTodo", "deleteTodo", "listTodos", "listWeekView"],
  week: ["loadWeek", "loadWeekSummary"],
  "weekly-retro": [
    "getWeeklyRetro", "getLatestClosedWeekRetro", "getPendingWeekRetro", "getWeekRetroImprovement", "decideWeekRetro",
  ],
};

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

// The migration intentionally spans owners and has its own guarded database tests.
const migration = { claim: ["claim", "ClaimError"] };

it("accounts for every runtime export from the database modules", () => {
  const modules = import.meta.glob("../db/*.ts", { eager: true });
  const actual = Object.entries(modules).flatMap(([path, module]) => {
    const name = path.slice("../db/".length, -".ts".length);
    return Object.keys(module as object).map((key) => `${name}.${key}`);
  });
  const expected = [matrix, unowned, migration].flatMap((group) =>
    Object.entries(group).flatMap(([module, members]) => members.map((name) => `${module}.${name}`)),
  );
  expect(actual.sort()).toEqual(expected.sort());
});
