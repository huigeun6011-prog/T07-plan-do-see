import type { OwnerId } from "./owner";
import type { NeonQueryFunctionInTransaction } from "@neondatabase/serverless";

type Transaction = NeonQueryFunctionInTransaction<false, false>;

export function lockRegistrationTodos(tx: Transaction, owner: OwnerId, root: string, now: Date) {
  // The next statement gets a fresh snapshot after any concurrent run write.
  return tx`
    SELECT t.id FROM todo t JOIN plan p ON p.root_id = t.plan_id AND p.owner_id = ${owner} AND p.use_yn = 'Y'
    WHERE t.owner_id = ${owner} AND t.entry_id = ${root} AND p.period_kind IN ('weekly','monthly')
      AND p.starts_at <= ${now} AND p.ends_at > ${now}
      AND current_setting('pds.entry_retired', true) = '1'
    ORDER BY t.id FOR UPDATE OF t
  `;
}

export function syncRecurringTodos(tx: Transaction, owner: OwnerId, root: string, now: Date) {
  return tx`
    WITH targets AS (
      SELECT p.owner_id, p.root_id AS plan_id, p.ends_at, e.id AS version_id, e.title, e.memo,
        e.character_id, e.tags, e.clear_minutes * e.target_count AS minutes, e.target_count,
        EXISTS (SELECT 1 FROM entry h WHERE h.root_id = ${root} AND h.owner_id = ${owner} AND h.use_yn = 'H') AS hidden
      FROM plan p
      LEFT JOIN entry e ON e.root_id = ${root} AND e.owner_id = ${owner} AND e.use_yn = 'Y' AND e.period_kind = p.period_kind
      WHERE p.owner_id = ${owner} AND p.use_yn = 'Y' AND p.period_kind IN ('weekly','monthly')
        AND p.starts_at <= ${now} AND p.ends_at > ${now}
        AND current_setting('pds.entry_retired', true) = '1'
    ), synced AS (
      UPDATE todo t SET use_yn = 'Y', title = s.title, note = COALESCE(s.memo, t.note),
        character_id = s.character_id, due_at = s.ends_at, tags = s.tags,
        expected_minutes = s.minutes, target_count = s.target_count, entry_version_id = s.version_id
      FROM targets s WHERE t.owner_id = ${owner} AND t.plan_id = s.plan_id AND t.entry_id = ${root}
        AND s.version_id IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM run_record r WHERE r.todo_id = t.id AND r.owner_id = ${owner} AND r.use_yn = 'Y')
    ), timing_off AS (
      -- A todo with a record stays frozen, except that turning the time off clears expected_minutes (nothing else).
      UPDATE todo t SET expected_minutes = NULL
      FROM targets s WHERE t.owner_id = ${owner} AND t.plan_id = s.plan_id AND t.entry_id = ${root}
        AND s.version_id IS NOT NULL AND s.minutes IS NULL AND t.expected_minutes IS NOT NULL
        AND EXISTS (SELECT 1 FROM run_record r WHERE r.todo_id = t.id AND r.owner_id = ${owner} AND r.use_yn = 'Y')
    ), unhidden AS (
      -- Restoring a hidden mission shows its todo again, records untouched (ADR 0019).
      UPDATE todo t SET use_yn = 'Y'
      FROM targets s WHERE t.owner_id = ${owner} AND t.plan_id = s.plan_id AND t.entry_id = ${root}
        AND s.version_id IS NOT NULL AND t.use_yn = 'N'
        AND EXISTS (SELECT 1 FROM run_record r WHERE r.todo_id = t.id AND r.owner_id = ${owner} AND r.use_yn = 'Y' AND r.done)
    ), retired AS (
      -- Deleting keeps todos with a completed run visible; hiding does not (the records stay).
      UPDATE todo t SET use_yn = 'N'
      FROM targets s WHERE t.owner_id = ${owner} AND t.plan_id = s.plan_id AND t.entry_id = ${root}
        AND s.version_id IS NULL
        AND (s.hidden OR NOT EXISTS (SELECT 1 FROM run_record r WHERE r.todo_id = t.id AND r.owner_id = ${owner} AND r.use_yn = 'Y' AND r.done))
    )
    INSERT INTO todo (owner_id, plan_id, entry_id, entry_version_id, title, note, character_id, due_at, tags, expected_minutes, target_count)
    SELECT owner_id, plan_id, ${root}, version_id, title, memo, character_id, ends_at, tags, minutes, target_count
    FROM targets WHERE version_id IS NOT NULL
    ON CONFLICT (plan_id, entry_id) DO NOTHING
  `;
}
