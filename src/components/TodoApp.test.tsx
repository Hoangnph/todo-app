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
const mockUpdateTodo = vi.fn();

vi.mock("@/lib/todos", () => ({
  fetchTodos: (...args: unknown[]) => mockFetchTodos(...args),
  addTodo: (...args: unknown[]) => mockAddTodo(...args),
  toggleTodo: (...args: unknown[]) => mockToggleTodo(...args),
  deleteTodo: (...args: unknown[]) => mockDeleteTodo(...args),
  updateTodo: (...args: unknown[]) => mockUpdateTodo(...args),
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
import { showError } from "@/utils/toast";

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
  mockUpdateTodo.mockReset();
  vi.mocked(showError).mockReset();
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

describe("TodoApp - inline edit todo text", () => {
  it("reveals an input pre-filled with the todo's text when the Edit button is clicked", async () => {
    await renderAndWaitForLoad([makeTodo({ id: "todo-1", text: "Buy milk" })]);

    // Not in edit mode initially: no editable field holds the todo text.
    expect(screen.queryByDisplayValue("Buy milk")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Edit todo" }));

    const editInput = screen.getByDisplayValue("Buy milk");
    expect(editInput).toBeInTheDocument();
    // Original static text node is replaced by the editable field, not
    // duplicated alongside it.
    expect(screen.queryAllByText("Buy milk")).toHaveLength(0);
  });

  it("saves a changed value on Enter, calling updateTodo with the trimmed text and updating the display", async () => {
    mockUpdateTodo.mockResolvedValue(undefined);
    await renderAndWaitForLoad([makeTodo({ id: "todo-1", text: "Buy milk" })]);

    fireEvent.click(screen.getByRole("button", { name: "Edit todo" }));
    const editInput = screen.getByDisplayValue("Buy milk");
    fireEvent.change(editInput, { target: { value: "Buy oat milk" } });
    fireEvent.keyDown(editInput, { key: "Enter" });

    await waitFor(() => expect(mockUpdateTodo).toHaveBeenCalledTimes(1));
    expect(mockUpdateTodo).toHaveBeenCalledWith("todo-1", { text: "Buy oat milk" });

    // Edit mode exits and the new text is shown.
    await waitFor(() =>
      expect(screen.queryByDisplayValue("Buy oat milk")).not.toBeInTheDocument()
    );
    expect(screen.getByText("Buy oat milk")).toBeInTheDocument();
    expect(screen.queryByText("Buy milk")).not.toBeInTheDocument();
  });

  it("shows an inline error and does not call updateTodo when the text is emptied to only spaces", async () => {
    await renderAndWaitForLoad([makeTodo({ id: "todo-1", text: "Buy milk" })]);

    fireEvent.click(screen.getByRole("button", { name: "Edit todo" }));
    const editInput = screen.getByDisplayValue("Buy milk");
    fireEvent.change(editInput, { target: { value: "   " } });
    fireEvent.keyDown(editInput, { key: "Enter" });

    expect(await screen.findByText("Todo text cannot be empty.")).toBeInTheDocument();
    expect(mockUpdateTodo).not.toHaveBeenCalled();
    // Stays in edit mode (the input is still present, still holding the
    // whitespace-only value) rather than exiting edit mode.
    expect(editInput).toBeInTheDocument();
    expect(editInput).toHaveValue("   ");
  });

  it("is a no-op (does not call updateTodo) when Enter is pressed with the text unchanged", async () => {
    await renderAndWaitForLoad([makeTodo({ id: "todo-1", text: "Buy milk" })]);

    fireEvent.click(screen.getByRole("button", { name: "Edit todo" }));
    const editInput = screen.getByDisplayValue("Buy milk");
    fireEvent.keyDown(editInput, { key: "Enter" });

    expect(mockUpdateTodo).not.toHaveBeenCalled();
    // Exits edit mode back to the static display of the same text.
    await waitFor(() =>
      expect(screen.queryByDisplayValue("Buy milk")).not.toBeInTheDocument()
    );
    expect(screen.getByText("Buy milk")).toBeInTheDocument();
  });

  it("exits edit mode without saving on Escape, leaving the original text shown", async () => {
    await renderAndWaitForLoad([makeTodo({ id: "todo-1", text: "Buy milk" })]);

    fireEvent.click(screen.getByRole("button", { name: "Edit todo" }));
    const editInput = screen.getByDisplayValue("Buy milk");
    fireEvent.change(editInput, { target: { value: "Something else entirely" } });
    fireEvent.keyDown(editInput, { key: "Escape" });

    expect(mockUpdateTodo).not.toHaveBeenCalled();
    expect(screen.queryByDisplayValue("Something else entirely")).not.toBeInTheDocument();
    expect(screen.getByText("Buy milk")).toBeInTheDocument();
  });

  it("exits edit mode without saving when the Cancel button is clicked", async () => {
    await renderAndWaitForLoad([makeTodo({ id: "todo-1", text: "Buy milk" })]);

    fireEvent.click(screen.getByRole("button", { name: "Edit todo" }));
    const editInput = screen.getByDisplayValue("Buy milk");
    fireEvent.change(editInput, { target: { value: "Something else entirely" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel edit" }));

    expect(mockUpdateTodo).not.toHaveBeenCalled();
    expect(screen.queryByDisplayValue("Something else entirely")).not.toBeInTheDocument();
    expect(screen.getByText("Buy milk")).toBeInTheDocument();
  });

  it("saves a changed value via the Save button, calling updateTodo with the new text", async () => {
    mockUpdateTodo.mockResolvedValue(undefined);
    await renderAndWaitForLoad([makeTodo({ id: "todo-1", text: "Buy milk" })]);

    fireEvent.click(screen.getByRole("button", { name: "Edit todo" }));
    const editInput = screen.getByDisplayValue("Buy milk");
    fireEvent.change(editInput, { target: { value: "Buy bread" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(mockUpdateTodo).toHaveBeenCalledTimes(1));
    expect(mockUpdateTodo).toHaveBeenCalledWith("todo-1", { text: "Buy bread" });
    expect(await screen.findByText("Buy bread")).toBeInTheDocument();
  });

  it("reverts the optimistic text and calls showError when updateTodo rejects", async () => {
    mockUpdateTodo.mockRejectedValue(new Error("network down"));
    await renderAndWaitForLoad([makeTodo({ id: "todo-1", text: "Buy milk" })]);

    fireEvent.click(screen.getByRole("button", { name: "Edit todo" }));
    const editInput = screen.getByDisplayValue("Buy milk");
    fireEvent.change(editInput, { target: { value: "Buy oat milk" } });
    fireEvent.keyDown(editInput, { key: "Enter" });

    await waitFor(() => expect(mockUpdateTodo).toHaveBeenCalledTimes(1));
    expect(mockUpdateTodo).toHaveBeenCalledWith("todo-1", { text: "Buy oat milk" });
    await waitFor(() => expect(showError).toHaveBeenCalled());

    // A failed save keeps the row in edit mode (with the attempted text
    // still in the field) rather than discarding the user's edit, so the
    // input still shows the attempted value at this point.
    expect(screen.getByDisplayValue("Buy oat milk")).toBeInTheDocument();

    // But the underlying optimistic update was rolled back: cancelling out
    // of edit mode reveals the original text, not the failed attempt.
    fireEvent.click(screen.getByRole("button", { name: "Cancel edit" }));
    expect(screen.getByText("Buy milk")).toBeInTheDocument();
    expect(screen.queryByText("Buy oat milk")).not.toBeInTheDocument();
  });
});
