import { format } from "date-fns";
import { z } from "zod";
import { supabase, type Todo } from "@/lib/supabase";

/**
 * Data-access layer for the `todos` table.
 *
 * Rules enforced here:
 *  - Every Supabase call checks `error` and throws a typed `TodosError`
 *    instead of silently swallowing failures.
 *  - Every mutation (`insert`/`update`/`delete`) chains `.select()` so an
 *    RLS-denied write (which returns `error: null`, `data: []`) can be told
 *    apart from a real success. Without this, a write blocked by Row Level
 *    Security looks identical to a successful no-op.
 *  - `due_date` is always serialized from LOCAL date components via
 *    `date-fns`'s `format()`, never `Date.prototype.toISOString()` — the
 *    latter converts to UTC first, which shifts the calendar day for any
 *    user east of UTC (e.g. UTC+7 Vietnam) when the local time is between
 *    00:00 and 07:00.
 *  - Only the shared anon-key `supabase` client (src/lib/supabase.ts) is
 *    used. No service-role key ever appears in this module.
 */

/** Typed error thrown by every function in this module on failure. */
export class TodosError extends Error {
  cause?: unknown;

  constructor(message: string, cause?: unknown) {
    super(message);
    this.name = "TodosError";
    this.cause = cause;
  }
}

const TEXT_MAX_LENGTH = 500;

const textSchema = z
  .string()
  .trim()
  .min(1, "Todo text must not be empty")
  .max(TEXT_MAX_LENGTH, `Todo text must be ${TEXT_MAX_LENGTH} characters or fewer`);

const dueDateSchema = z
  .date()
  .nullable()
  .optional()
  .refine((d) => d === null || d === undefined || !Number.isNaN(d.getTime()), {
    message: "dueDate must be a valid Date",
  });

const addTodoInputSchema = z.object({
  text: textSchema,
  dueDate: dueDateSchema,
});

const updateTodoPatchSchema = z
  .object({
    text: textSchema.optional(),
    completed: z.boolean().optional(),
    dueDate: dueDateSchema,
  })
  .refine(
    (patch) =>
      patch.text !== undefined ||
      patch.completed !== undefined ||
      patch.dueDate !== undefined,
    { message: "updateTodo requires at least one field to update" }
  );

export type AddTodoInput = z.infer<typeof addTodoInputSchema>;
export type UpdateTodoPatch = z.infer<typeof updateTodoPatchSchema>;

/**
 * Serialize a Date to a Postgres `date`-compatible "YYYY-MM-DD" string using
 * LOCAL calendar components. Returns null for null input.
 *
 * Deliberately does NOT use `date.toISOString()`, which normalizes to UTC
 * and would shift the day for users ahead of UTC (e.g. a 2026-08-05 00:30
 * local time in UTC+7 becomes 2026-08-04T17:30:00.000Z, silently losing a
 * day).
 */
export function serializeDueDate(date: Date | null | undefined): string | null {
  if (date === null || date === undefined) return null;
  if (Number.isNaN(date.getTime())) {
    throw new TodosError("serializeDueDate received an invalid Date");
  }
  return format(date, "yyyy-MM-dd");
}

/** Fetch all todos visible to the current user (RLS-scoped), newest first. */
export async function fetchTodos(): Promise<Todo[]> {
  const { data, error } = await supabase
    .from("todos")
    .select("*")
    .order("created_at", { ascending: false });

  if (error) {
    throw new TodosError("Failed to fetch todos", error);
  }

  return data ?? [];
}

/** Insert a new todo and return the row as persisted by the server. */
export async function addTodo(input: { text: string; dueDate?: Date | null }): Promise<Todo> {
  const parsed = addTodoInputSchema.safeParse(input);
  if (!parsed.success) {
    throw new TodosError(
      `Invalid addTodo input: ${parsed.error.issues.map((i) => i.message).join("; ")}`,
      parsed.error
    );
  }

  const { text, dueDate } = parsed.data;

  const { data, error } = await supabase
    .from("todos")
    .insert({ text, due_date: serializeDueDate(dueDate) })
    .select()
    .single();

  if (error) {
    throw new TodosError("Failed to add todo", error);
  }
  if (!data) {
    // Should not happen alongside error === null, but guards against a
    // silently-empty insert (e.g. blocked by RLS with no explicit error).
    throw new TodosError("Insert reported success but returned no row");
  }

  return data;
}

/**
 * Update an existing todo. Validates the patch, applies only the provided
 * fields, and confirms the row actually changed server-side by chaining
 * `.select()` — an RLS-denied update returns `error: null` with zero rows,
 * which without `.select()` would be indistinguishable from success.
 */
export async function updateTodo(
  id: string,
  patch: { text?: string; completed?: boolean; dueDate?: Date | null }
): Promise<Todo> {
  if (!id) {
    throw new TodosError("updateTodo requires a todo id");
  }

  const parsed = updateTodoPatchSchema.safeParse(patch);
  if (!parsed.success) {
    throw new TodosError(
      `Invalid updateTodo patch: ${parsed.error.issues.map((i) => i.message).join("; ")}`,
      parsed.error
    );
  }

  const { text, completed, dueDate } = parsed.data;

  const updatePayload: Record<string, unknown> = {};
  if (text !== undefined) updatePayload.text = text;
  if (completed !== undefined) updatePayload.completed = completed;
  if (dueDate !== undefined) updatePayload.due_date = serializeDueDate(dueDate);

  const { data, error } = await supabase
    .from("todos")
    .update(updatePayload)
    .eq("id", id)
    .select()
    .single();

  if (error) {
    throw new TodosError("Failed to update todo", error);
  }
  if (!data) {
    throw new TodosError(
      "Update affected no rows (todo not found, or blocked by permissions)"
    );
  }

  return data;
}

/** Toggle the `completed` flag on a todo. Thin wrapper over `updateTodo`. */
export async function toggleTodo(id: string, completed: boolean): Promise<Todo> {
  return updateTodo(id, { completed });
}

/**
 * Delete a todo. Chains `.select()` so a blocked/no-op delete (RLS denial
 * or already-deleted row) is detected instead of reported as success.
 */
export async function deleteTodo(id: string): Promise<void> {
  if (!id) {
    throw new TodosError("deleteTodo requires a todo id");
  }

  const { data, error } = await supabase.from("todos").delete().eq("id", id).select();

  if (error) {
    throw new TodosError("Failed to delete todo", error);
  }
  if (!data || data.length === 0) {
    throw new TodosError(
      "Delete affected no rows (todo not found, or blocked by permissions)"
    );
  }
}
