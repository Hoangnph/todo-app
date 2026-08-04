import { describe, it, expect } from "vitest";
import type { Todo } from "@/lib/supabase";
import {
  classifyDueDate,
  getDueStatus,
  sortTodosForDisplay,
  getLocalToday,
  parseLocalDueDate,
  DUE_SOON_WINDOW_DAYS,
} from "@/lib/dueDateStatus";

// ---------------------------------------------------------------------------
// Deterministic "now": local 2026-08-05 (a Wednesday). Every classify/sort
// test below injects this fixed `now` explicitly rather than relying on the
// ambient wall clock, so the suite behaves identically today and a year from
// now — see the module's own doc comment on why "today" must always be an
// explicit parameter.
// ---------------------------------------------------------------------------
const NOW = new Date(2026, 7, 5); // local Aug 5, 2026
const TODAY_STR = "2026-08-05";
const YESTERDAY_STR = "2026-08-04"; // today - 1
const TOMORROW_STR = "2026-08-06"; // today + 1
const PLUS_2_STR = "2026-08-07"; // today + 2
const PLUS_3_STR = "2026-08-08"; // today + 3 (DUE_SOON_WINDOW_DAYS boundary, inclusive)
const PLUS_4_STR = "2026-08-09"; // today + 4 (first day that is "upcoming")

function makeTodo(overrides: Partial<Todo> = {}): Todo {
  return {
    id: "t1",
    text: "Task",
    completed: false,
    created_at: "2026-08-01T00:00:00.000Z",
    due_date: null,
    user_id: "user-1",
    ...overrides,
  };
}

describe("DUE_SOON_WINDOW_DAYS", () => {
  it("is 3", () => {
    expect(DUE_SOON_WINDOW_DAYS).toBe(3);
  });
});

describe("classifyDueDate", () => {
  it("classifies a due_date from yesterday as overdue", () => {
    const todo = makeTodo({ due_date: YESTERDAY_STR });
    expect(classifyDueDate(todo, NOW)).toBe("overdue");
  });

  it("classifies a due_date of today as due-today", () => {
    const todo = makeTodo({ due_date: TODAY_STR });
    expect(classifyDueDate(todo, NOW)).toBe("due-today");
  });

  it("classifies a due_date of tomorrow (today+1) as due-soon", () => {
    const todo = makeTodo({ due_date: TOMORROW_STR });
    expect(classifyDueDate(todo, NOW)).toBe("due-soon");
  });

  it("classifies a due_date of today+2 as due-soon", () => {
    const todo = makeTodo({ due_date: PLUS_2_STR });
    expect(classifyDueDate(todo, NOW)).toBe("due-soon");
  });

  it("boundary: due_date of today+DUE_SOON_WINDOW_DAYS (today+3) is due-soon (inclusive)", () => {
    const todo = makeTodo({ due_date: PLUS_3_STR });
    expect(classifyDueDate(todo, NOW)).toBe("due-soon");
  });

  it("boundary: due_date of today+DUE_SOON_WINDOW_DAYS+1 (today+4) is upcoming (exclusive)", () => {
    const todo = makeTodo({ due_date: PLUS_4_STR });
    expect(classifyDueDate(todo, NOW)).toBe("upcoming");
  });

  it("classifies a null due_date as none", () => {
    const todo = makeTodo({ due_date: null });
    expect(classifyDueDate(todo, NOW)).toBe("none");
  });

  it("suppresses urgency for a completed todo even when its due_date is overdue", () => {
    const todo = makeTodo({ due_date: YESTERDAY_STR, completed: true });
    expect(classifyDueDate(todo, NOW)).toBe("none");
  });

  it("suppresses urgency for a completed todo even when its due_date is today", () => {
    const todo = makeTodo({ due_date: TODAY_STR, completed: true });
    expect(classifyDueDate(todo, NOW)).toBe("none");
  });

  it("getDueStatus is an alias with identical behavior to classifyDueDate", () => {
    const overdueTodo = makeTodo({ due_date: YESTERDAY_STR });
    const upcomingTodo = makeTodo({ due_date: PLUS_4_STR });
    expect(getDueStatus(overdueTodo, NOW)).toBe("overdue");
    expect(getDueStatus(upcomingTodo, NOW)).toBe("upcoming");
    expect(getDueStatus).toBe(classifyDueDate);
  });

  it("defaults to the real wall clock when now is omitted (uses current date)", () => {
    // Not a determinism-sensitive assertion: a due_date far in the past
    // relative to any plausible test-run date must be "overdue" regardless
    // of when the suite actually executes.
    const todo = makeTodo({ due_date: "2000-01-01" });
    expect(classifyDueDate(todo)).toBe("overdue");
  });
});

describe("getLocalToday", () => {
  it("returns local midnight for the given now (h/m/s/ms all zero)", () => {
    const now = new Date(2026, 7, 5, 14, 37, 22, 456);
    const today = getLocalToday(now);
    expect(today.getFullYear()).toBe(2026);
    expect(today.getMonth()).toBe(7);
    expect(today.getDate()).toBe(5);
    expect(today.getHours()).toBe(0);
    expect(today.getMinutes()).toBe(0);
    expect(today.getSeconds()).toBe(0);
    expect(today.getMilliseconds()).toBe(0);
  });
});

describe("parseLocalDueDate", () => {
  it("parses a YYYY-MM-DD string into a local-midnight Date with matching calendar fields", () => {
    const d = parseLocalDueDate("2026-08-05");
    expect(d.getFullYear()).toBe(2026);
    expect(d.getMonth()).toBe(7); // August, 0-indexed
    expect(d.getDate()).toBe(5);
    expect(d.getHours()).toBe(0);
    expect(d.getMinutes()).toBe(0);
    expect(d.getSeconds()).toBe(0);
  });

  it("returns null for a null input", () => {
    expect(parseLocalDueDate(null)).toBeNull();
  });
});

describe("sortTodosForDisplay", () => {
  it("returns a NEW array and does not mutate the input array or its order", () => {
    const input: Todo[] = [
      makeTodo({ id: "a", due_date: PLUS_4_STR }),
      makeTodo({ id: "b", due_date: YESTERDAY_STR }),
    ];
    const inputSnapshot = [...input];

    const result = sortTodosForDisplay(input, NOW);

    expect(result).not.toBe(input);
    expect(input).toEqual(inputSnapshot); // input order/contents unchanged
    expect(input[0].id).toBe("a");
    expect(input[1].id).toBe("b");
  });

  it("orders overdue, due-today, due-soon, upcoming, then no-date, earlier due_date first within a group", () => {
    const overdueEarly = makeTodo({ id: "overdue-early", due_date: "2026-08-01" });
    const overdueLate = makeTodo({ id: "overdue-late", due_date: YESTERDAY_STR });
    const dueToday = makeTodo({ id: "due-today", due_date: TODAY_STR });
    const dueSoonEarly = makeTodo({ id: "due-soon-early", due_date: TOMORROW_STR });
    const dueSoonLate = makeTodo({ id: "due-soon-late", due_date: PLUS_3_STR });
    const upcoming = makeTodo({ id: "upcoming", due_date: PLUS_4_STR });
    const noDate1 = makeTodo({
      id: "no-date-1",
      due_date: null,
      created_at: "2026-08-02T00:00:00.000Z",
    });
    const noDate2 = makeTodo({
      id: "no-date-2",
      due_date: null,
      created_at: "2026-08-03T00:00:00.000Z", // newer -> should come before no-date-1
    });

    // Deliberately shuffled input order.
    const input: Todo[] = [
      upcoming,
      noDate1,
      dueSoonLate,
      overdueLate,
      dueToday,
      noDate2,
      overdueEarly,
      dueSoonEarly,
    ];

    const result = sortTodosForDisplay(input, NOW);

    expect(result.map((t) => t.id)).toEqual([
      "overdue-early",
      "overdue-late",
      "due-today",
      "due-soon-early",
      "due-soon-late",
      "upcoming",
      "no-date-2", // newer created_at first among null due_date
      "no-date-1",
    ]);
  });

  it("returns an empty array unchanged for an empty input", () => {
    expect(sortTodosForDisplay([], NOW)).toEqual([]);
  });
});
