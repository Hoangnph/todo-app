import { describe, it, expect, vi, beforeEach, beforeAll, afterAll } from "vitest";

// ---------------------------------------------------------------------------
// Mock the shared Supabase client. `todos.ts` only ever calls
// `supabase.from(table)`, so we intercept that and hand back a chainable
// "query builder" stub that mirrors the real supabase-js shape:
//   - filter/mutation methods (select/insert/update/delete/eq) return the
//     same builder so calls can be chained arbitrarily deep, exactly like
//     the real PostgrestFilterBuilder.
//   - the builder is itself "thenable" (has a `.then`), so `await`-ing it
//     anywhere in the chain (e.g. after `.order(...)` or `.select()`)
//     resolves to the configured `{ data, error }` result — again mirroring
//     real supabase-js, where every step of the chain is awaitable.
//   - `.single()` explicitly resolves to the same configured result.
// ---------------------------------------------------------------------------
const mockFrom = vi.fn();

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: (...args: unknown[]) => mockFrom(...args),
  },
}));

import {
  fetchTodos,
  addTodo,
  updateTodo,
  toggleTodo,
  deleteTodo,
  serializeDueDate,
  TodosError,
} from "./todos";

type QueryResult = { data: unknown; error: unknown };

function makeQueryBuilder(result: QueryResult) {
  const builder: Record<string, unknown> = {
    select: vi.fn(() => builder),
    insert: vi.fn(() => builder),
    update: vi.fn(() => builder),
    delete: vi.fn(() => builder),
    eq: vi.fn(() => builder),
    order: vi.fn(() => builder),
    single: vi.fn(() => Promise.resolve(result)),
    then: (onFulfilled: (r: QueryResult) => unknown, onRejected?: (e: unknown) => unknown) =>
      Promise.resolve(result).then(onFulfilled, onRejected),
  };
  return builder;
}

beforeEach(() => {
  mockFrom.mockReset();
});

// ===========================================================================
// serializeDueDate
// ===========================================================================
describe("serializeDueDate", () => {
  // The whole point of this function (per the module's own doc comment) is
  // to avoid `Date.prototype.toISOString()`, which normalizes to UTC and
  // shifts the calendar day for any user east of UTC when local time is
  // between 00:00 and 07:00. We pin the process timezone to Asia/Ho_Chi_Minh
  // (UTC+7) for these tests so the guard is exercised deterministically,
  // regardless of the timezone of the machine actually running the suite.
  const originalTz = process.env.TZ;

  beforeAll(() => {
    process.env.TZ = "Asia/Ho_Chi_Minh";
  });

  afterAll(() => {
    process.env.TZ = originalTz;
  });

  it("returns null for a null date", () => {
    expect(serializeDueDate(null)).toBeNull();
  });

  it("returns null for an undefined date", () => {
    expect(serializeDueDate(undefined)).toBeNull();
  });

  it("serializes a plain local date to YYYY-MM-DD", () => {
    const d = new Date(2026, 7, 5, 14, 0, 0); // 5 Aug 2026, 2pm local
    expect(serializeDueDate(d)).toBe("2026-08-05");
  });

  it("pads single-digit month and day with a leading zero", () => {
    const d = new Date(2026, 0, 5); // 5 Jan 2026
    expect(serializeDueDate(d)).toBe("2026-01-05");
  });

  // CRITICAL regression guard: local midnight must not roll back a day.
  // Under UTC+7, `new Date(2026, 7, 5, 0, 30)` is 2026-08-04T17:30:00.000Z.
  // A UTC-based serializer (`date.toISOString().slice(0, 10)`) would return
  // "2026-08-04" here — the wrong calendar day. serializeDueDate must
  // still return "2026-08-05" because it reads LOCAL components.
  it("does NOT off-by-one a local-midnight date (UTC bug guard)", () => {
    const localMidnight = new Date(2026, 7, 5, 0, 30, 0); // 00:30 local, 5 Aug 2026
    // Sanity check the premise: this instant really is the previous day in UTC.
    expect(localMidnight.toISOString().slice(0, 10)).toBe("2026-08-04");
    // serializeDueDate must resist that and return the LOCAL day.
    expect(serializeDueDate(localMidnight)).toBe("2026-08-05");
  });

  it("does NOT off-by-one a late-evening local date either", () => {
    const lateEvening = new Date(2026, 7, 5, 23, 59, 0);
    expect(serializeDueDate(lateEvening)).toBe("2026-08-05");
  });

  it("throws TodosError for an invalid Date object", () => {
    const invalid = new Date("not-a-real-date");
    expect(() => serializeDueDate(invalid)).toThrow(TodosError);
  });
});

// ===========================================================================
// fetchTodos
// ===========================================================================
describe("fetchTodos", () => {
  it("returns the rows from a successful select", async () => {
    const rows = [
      { id: "1", text: "A", completed: false, created_at: "2026-01-01", due_date: null, user_id: "u1" },
    ];
    mockFrom.mockReturnValue(makeQueryBuilder({ data: rows, error: null }));

    const result = await fetchTodos();

    expect(result).toEqual(rows);
    expect(mockFrom).toHaveBeenCalledWith("todos");
  });

  it("returns an empty array when data is null (no rows, no error)", async () => {
    mockFrom.mockReturnValue(makeQueryBuilder({ data: null, error: null }));

    const result = await fetchTodos();

    expect(result).toEqual([]);
  });

  it("throws TodosError when supabase reports an error", async () => {
    mockFrom.mockReturnValue(
      makeQueryBuilder({ data: null, error: { message: "permission denied" } })
    );

    await expect(fetchTodos()).rejects.toThrow(TodosError);
  });
});

// ===========================================================================
// addTodo
// ===========================================================================
describe("addTodo", () => {
  it("rejects empty text without calling supabase", async () => {
    await expect(addTodo({ text: "" })).rejects.toThrow(TodosError);
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it("rejects whitespace-only text without calling supabase", async () => {
    await expect(addTodo({ text: "    " })).rejects.toThrow(TodosError);
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it("rejects text longer than 500 characters without calling supabase", async () => {
    const tooLong = "a".repeat(501);
    await expect(addTodo({ text: tooLong })).rejects.toThrow(TodosError);
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it("accepts text at exactly the 500-character boundary", async () => {
    const boundary = "a".repeat(500);
    const row = { id: "1", text: boundary, completed: false, created_at: "now", due_date: null, user_id: "u1" };
    mockFrom.mockReturnValue(makeQueryBuilder({ data: row, error: null }));

    const result = await addTodo({ text: boundary });

    expect(result).toEqual(row);
  });

  it("trims text and serializes the due date before sending to supabase", async () => {
    const builder = makeQueryBuilder({
      data: { id: "1", text: "Buy milk", completed: false, created_at: "now", due_date: "2026-08-05", user_id: "u1" },
      error: null,
    });
    mockFrom.mockReturnValue(builder);

    await addTodo({ text: "  Buy milk  ", dueDate: new Date(2026, 7, 5) });

    expect(builder.insert).toHaveBeenCalledWith({ text: "Buy milk", due_date: "2026-08-05" });
  });

  it("sends a null due_date when no due date is given", async () => {
    const builder = makeQueryBuilder({
      data: { id: "1", text: "Buy milk", completed: false, created_at: "now", due_date: null, user_id: "u1" },
      error: null,
    });
    mockFrom.mockReturnValue(builder);

    await addTodo({ text: "Buy milk" });

    expect(builder.insert).toHaveBeenCalledWith({ text: "Buy milk", due_date: null });
  });

  it("throws TodosError when supabase reports an error", async () => {
    mockFrom.mockReturnValue(
      makeQueryBuilder({ data: null, error: { message: "insert failed" } })
    );

    await expect(addTodo({ text: "Buy milk" })).rejects.toThrow(TodosError);
  });

  it("throws TodosError when the insert reports success but returns no row (RLS-denied no-op)", async () => {
    mockFrom.mockReturnValue(makeQueryBuilder({ data: null, error: null }));

    await expect(addTodo({ text: "Buy milk" })).rejects.toThrow(TodosError);
  });
});

// ===========================================================================
// updateTodo / toggleTodo
// ===========================================================================
describe("updateTodo", () => {
  it("throws TodosError when id is empty, without calling supabase", async () => {
    await expect(updateTodo("", { completed: true })).rejects.toThrow(TodosError);
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it("rejects an empty patch (no fields to update)", async () => {
    await expect(updateTodo("id-1", {})).rejects.toThrow(TodosError);
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it("rejects text longer than 500 characters", async () => {
    await expect(updateTodo("id-1", { text: "a".repeat(501) })).rejects.toThrow(TodosError);
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it("sends only the provided fields in the update payload", async () => {
    const row = { id: "id-1", text: "x", completed: true, created_at: "now", due_date: null, user_id: "u1" };
    const builder = makeQueryBuilder({ data: row, error: null });
    mockFrom.mockReturnValue(builder);

    await updateTodo("id-1", { completed: true });

    expect(builder.update).toHaveBeenCalledWith({ completed: true });
    expect(builder.eq).toHaveBeenCalledWith("id", "id-1");
  });

  it("throws TodosError when supabase reports an error", async () => {
    mockFrom.mockReturnValue(
      makeQueryBuilder({ data: null, error: { message: "update failed" } })
    );

    await expect(updateTodo("id-1", { completed: true })).rejects.toThrow(TodosError);
  });

  it("throws TodosError when the update affects no rows (RLS-denied no-op)", async () => {
    mockFrom.mockReturnValue(makeQueryBuilder({ data: null, error: null }));

    await expect(updateTodo("id-1", { completed: true })).rejects.toThrow(TodosError);
  });
});

describe("toggleTodo", () => {
  it("updates only the completed flag via updateTodo", async () => {
    const row = { id: "id-1", text: "x", completed: true, created_at: "now", due_date: null, user_id: "u1" };
    const builder = makeQueryBuilder({ data: row, error: null });
    mockFrom.mockReturnValue(builder);

    const result = await toggleTodo("id-1", true);

    expect(builder.update).toHaveBeenCalledWith({ completed: true });
    expect(result).toEqual(row);
  });
});

// ===========================================================================
// deleteTodo
// ===========================================================================
describe("deleteTodo", () => {
  it("throws TodosError when id is empty, without calling supabase", async () => {
    await expect(deleteTodo("")).rejects.toThrow(TodosError);
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it("resolves without throwing on a successful delete", async () => {
    const builder = makeQueryBuilder({ data: [{ id: "id-1" }], error: null });
    mockFrom.mockReturnValue(builder);

    await expect(deleteTodo("id-1")).resolves.toBeUndefined();
    expect(builder.eq).toHaveBeenCalledWith("id", "id-1");
  });

  it("throws TodosError when supabase reports an error", async () => {
    mockFrom.mockReturnValue(
      makeQueryBuilder({ data: null, error: { message: "delete failed" } })
    );

    await expect(deleteTodo("id-1")).rejects.toThrow(TodosError);
  });

  it("throws TodosError when the delete affects no rows (RLS-denied no-op)", async () => {
    mockFrom.mockReturnValue(makeQueryBuilder({ data: [], error: null }));

    await expect(deleteTodo("id-1")).rejects.toThrow(TodosError);
  });
});
