/// <reference types="vite/client" />

// Every owned function is exercised by the two-owner matrix in owner-access.test.ts.
export const matrix = {
  account: ["deleteOwnerData"],
  changes: ["applyChanges"],
  characters: [
    "createCharacter", "listCharacters", "getCharacter", "renameCharacter",
    "setCharacterOrder", "setCharacterColor", "hideCharacter",
  ],
  "day-plan": ["confirmDayPlan", "reviseDayPlan", "reorderDayPlan", "getDayPlan", "getDayPlanHistory", "setPickMissReason"],
  entries: ["createEntry", "editEntry", "deleteEntry", "getActiveEntry", "setEntryOrder", "listEntries", "getEntryHistory", "hideEntry", "restoreEntry", "listHiddenEntries"],
  "entry-limits": ["checkBossSlots", "lockBossCharacters"],
  export: ["buildExport", "buildResponse"],
  improvement: ["saveImprovement", "getImprovement", "removeImprovement", "listPlansNeedingRetro"],
  observation: ["loadObservation"],
  plans: [
    "ensurePeriodPlan", "generateTodos", "ensureCurrentPlans", "createEventPlan",
    "editPlan", "getPlan", "getPlanHistory", "listPlans",
  ],
  register: ["loadRegistration", "reorderEntries", "reorderOwnerEntries", "reorderCharacters", "commitEntryLines"],
  "registration-sync": ["lockRegistrationTodos", "syncRecurringTodos"],
  retro: ["getRetroEvidence", "getRetro", "getRetroByGroup", "listRetroHistory", "getOverview"],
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

export const databaseModules = import.meta.glob("../../db/*.ts", { eager: true });
