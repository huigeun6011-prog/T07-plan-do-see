import { ValidationError } from "./validate";

const supportedSortKeys = {
  due_at: true,
  priority: true,
  title: true,
  created_at: true,
  expected_minutes: true,
};

export type TodoSort = { key: keyof typeof supportedSortKeys; direction: "asc" | "desc" };

export function validateTodoSort(sort: TodoSort): TodoSort {
  const { key, direction } = sort ?? {};
  if (typeof key !== "string" || !Object.hasOwn(supportedSortKeys, key)) {
    throw new ValidationError("sort", "Choose a supported sort key.");
  }
  if (direction !== "asc" && direction !== "desc") {
    throw new ValidationError("direction", "Choose asc or desc.");
  }
  return { key, direction };
}
