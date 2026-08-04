import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent, act } from "@testing-library/react";
import type { Todo } from "@/lib/supabase";

// ---------------------------------------------------------------------------
// Mock the data-access layer and auth hook that TodoApp depends on, so the
// component is tested in isolation from Supabase/network and from real
// authentication state.
// ---------------------------------------------------------------------------
const mockFetchTodos = vi.fn();
const mockAddTodo = vi.fn();
const mockToggleTodo = vi.fn();
const mockDeleteTodo = vi.fn();

vi.mock("@/lib/todos", () => ({
  fetchTodos: (...args: unknown[]) => mockFetchTodos(...args),
  addTodo: (...args: unknown[]) => mockAddTodo(...args),
  toggleTodo: (...args: unknown[]) => mockToggleTodo(...args),
  deleteTodo: (...args: unknown[]) => mockDeleteTodo(...args),
}));

vi.mock("@/lib/auth", () => ({
  useAuth: () => ({
    user: { email: "hoangnph@gmail.com" },
    session: null,
    loading: false,
    signUp: vi.fn(),
    signIn: vi.fn(),
    signOut: vi.fn(),
  }),
}));

vi.mock("@/utils/toast", () => ({
  showError: vi.fn(),
  showSuccess: vi.fn(),
  showLoading: vi.fn(),
  dismissToast: vi.fn(),
}));

import TodoApp from "./TodoApp";

function makeTodo(overrides: Partial<Todo> = {}): Todo {
  return {
    id: "todo-1",
    text: "Buy milk",
    completed: false,
    created_at: "2026-08-01T00:00:00.000Z",
    due_date: null,
    user_id: "user-1",
    ...overrides,
  };
}

async function renderAndWaitForLoad(todos: Todo[] = []) {
  mockFetchTodos.mockResolvedValue(todos);
  render(<TodoApp />);
  // Loading state resolves once fetchTodos() settles.
  await waitFor(() => expect(screen.queryByText("Đang tải...")).not.toBeInTheDocument());
}

beforeEach(() => {
  mockFetchTodos.mockReset();
  mockAddTodo.mockReset();
  mockToggleTodo.mockReset();
  mockDeleteTodo.mockReset();
});

describe("TodoApp - due date entry", () => {
  it("shows an inline error and does not call addTodo for an unparseable due-date phrase", async () => {
    await renderAndWaitForLoad([]);

    fireEvent.change(screen.getByPlaceholderText("What needs to be done?"), {
      target: { value: "Buy milk" },
    });
    fireEvent.change(screen.getByPlaceholderText("Due (vd: ngày mai)"), {
      target: { value: "not a real date" },
    });

    fireEvent.click(screen.getByRole("button", { name: /add/i }));

    expect(
      await screen.findByText(
        "Không hiểu ngày này. Thử 'hôm nay', 'ngày mai', hoặc dd/mm/yyyy."
      )
    ).toBeInTheDocument();

    // No silent drop: the request must never reach the data layer.
    expect(mockAddTodo).not.toHaveBeenCalled();
    // Nor should the text input have been cleared, since nothing was added.
    expect(screen.getByPlaceholderText("What needs to be done?")).toHaveValue("Buy milk");
  });

  it("clears a previous due-date error once the field is edited again", async () => {
    await renderAndWaitForLoad([]);

    fireEvent.change(screen.getByPlaceholderText("What needs to be done?"), {
      target: { value: "Buy milk" },
    });
    const dueInput = screen.getByPlaceholderText("Due (vd: ngày mai)");
    fireEvent.change(dueInput, { target: { value: "gibberish" } });
    fireEvent.click(screen.getByRole("button", { name: /add/i }));

    await screen.findByText(
      "Không hiểu ngày này. Thử 'hôm nay', 'ngày mai', hoặc dd/mm/yyyy."
    );

    fireEvent.change(dueInput, { target: { value: "25/12/2026" } });

    expect(
      screen.queryByText("Không hiểu ngày này. Thử 'hôm nay', 'ngày mai', hoặc dd/mm/yyyy.")
    ).not.toBeInTheDocument();
  });

  it("calls addTodo with a parsed Date when the due-date phrase is valid", async () => {
    mockAddTodo.mockResolvedValue(
      makeTodo({ id: "new-1", text: "Buy milk", due_date: "2026-12-25" })
    );
    await renderAndWaitForLoad([]);

    fireEvent.change(screen.getByPlaceholderText("What needs to be done?"), {
      target: { value: "Buy milk" },
    });
    fireEvent.change(screen.getByPlaceholderText("Due (vd: ngày mai)"), {
      target: { value: "25/12/2026" },
    });
    fireEvent.click(screen.getByRole("button", { name: /add/i }));

    await waitFor(() => expect(mockAddTodo).toHaveBeenCalledTimes(1));
    const call = mockAddTodo.mock.calls[0][0];
    expect(call.text).toBe("Buy milk");
    expect(call.dueDate).toBeInstanceOf(Date);
    expect(call.dueDate.getFullYear()).toBe(2026);
    expect(call.dueDate.getMonth()).toBe(11); // December, 0-indexed
    expect(call.dueDate.getDate()).toBe(25);
  });
});

describe("TodoApp - rendering todos", () => {
  it("renders a todo's formatted due date", async () => {
    await renderAndWaitForLoad([makeTodo({ due_date: "2026-08-05" })]);

    expect(screen.getByText("Buy milk")).toBeInTheDocument();
    expect(screen.getByText("Due 05/08/2026")).toBeInTheDocument();
  });

  it("does not render a due-date line for a todo without a due date", async () => {
    await renderAndWaitForLoad([makeTodo({ due_date: null })]);

    expect(screen.getByText("Buy milk")).toBeInTheDocument();
    // Only the sr-only field label starts with "Due date" (no due line rendered
    // for this todo); the per-item due line has the shape "Due dd/mm/yyyy".
    expect(screen.queryByText(/^Due \d/)).not.toBeInTheDocument();
  });
});

describe("TodoApp - due-date urgency badge", () => {
  // classifyDueDate (used internally by TodoApp) is called with the real
  // wall clock, so these dates are computed relative to the actual current
  // date rather than hardcoded — the test stays correct no matter when it
  // runs, instead of depending on the sandbox's current date.
  function isoDateOffsetFromToday(offsetDays: number): string {
    const d = new Date();
    d.setDate(d.getDate() + offsetDays);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  it('renders an "Overdue" badge for an incomplete todo whose due_date is in the past', async () => {
    await renderAndWaitForLoad([
      makeTodo({ due_date: isoDateOffsetFromToday(-1), completed: false }),
    ]);

    expect(screen.getByText("Overdue")).toBeInTheDocument();
  });

  it('does not render an "Overdue" badge for a completed todo, even with an overdue due_date', async () => {
    await renderAndWaitForLoad([
      makeTodo({ due_date: isoDateOffsetFromToday(-1), completed: true }),
    ]);

    expect(screen.getByText("Buy milk")).toBeInTheDocument();
    expect(screen.queryByText("Overdue")).not.toBeInTheDocument();
  });

  it('renders a "Due today" badge for an incomplete todo due today', async () => {
    await renderAndWaitForLoad([
      makeTodo({ due_date: isoDateOffsetFromToday(0), completed: false }),
    ]);

    expect(screen.getByText("Due today")).toBeInTheDocument();
  });
});

describe("TodoApp - add in-flight guard", () => {
  it("disables the Add button and shows a busy label while the add is pending", async () => {
    let resolveAdd!: (todo: Todo) => void;
    mockAddTodo.mockReturnValue(
      new Promise<Todo>((resolve) => {
        resolveAdd = resolve;
      })
    );
    await renderAndWaitForLoad([]);

    fireEvent.change(screen.getByPlaceholderText("What needs to be done?"), {
      target: { value: "Buy milk" },
    });
    fireEvent.click(screen.getByRole("button", { name: /add/i }));

    const busyButton = await screen.findByRole("button", { name: /adding/i });
    expect(busyButton).toBeDisabled();

    await act(async () => {
      resolveAdd(makeTodo({ id: "new-1" }));
    });

    // Once the add settles, the button label reverts (isAdding guard lifted).
    // The button itself stays disabled at this instant only because the
    // successful add cleared the text input (`!input.trim()` condition) —
    // typing new text proves it is no longer gated by isAdding.
    const idleButton = await screen.findByRole("button", { name: /^add$/i });
    expect(idleButton).toBeDisabled();
    fireEvent.change(screen.getByPlaceholderText("What needs to be done?"), {
      target: { value: "Buy eggs" },
    });
    expect(screen.getByRole("button", { name: /^add$/i })).not.toBeDisabled();
  });
});
