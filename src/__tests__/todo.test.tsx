import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import TodoApp from "@/components/TodoApp";

// This file previously stubbed `signInAnonymously`, which was removed when
// real email/password auth landed (see src/lib/auth.tsx — signUp/signIn use
// supabase.auth.signUp / signInWithPassword, never signInAnonymously). That
// mock was dead code asserting almost nothing. It's replaced here with real
// coverage of TodoApp's initial load lifecycle: the loading -> loaded
// transition and the fetch-failure path, neither of which existed before.
//
// Due-date-specific UI behavior (parse errors, formatted due dates, the
// in-flight add guard) is covered separately in
// src/components/TodoApp.test.tsx. Data-layer behavior (validation, error
// handling, date serialization) is covered in src/lib/todos.test.ts.

const mockFetchTodos = vi.fn();

vi.mock("@/lib/todos", () => ({
  fetchTodos: (...args: unknown[]) => mockFetchTodos(...args),
  addTodo: vi.fn(),
  toggleTodo: vi.fn(),
  deleteTodo: vi.fn(),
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

beforeEach(() => {
  mockFetchTodos.mockReset();
});

describe("TodoApp initial load", () => {
  it("shows a loading state, then the empty-list message once todos resolve", async () => {
    mockFetchTodos.mockResolvedValue([]);

    render(<TodoApp />);

    expect(screen.getByText("Đang tải...")).toBeInTheDocument();

    await waitFor(() =>
      expect(screen.getByText("No tasks yet. Add one above!")).toBeInTheDocument()
    );
    expect(screen.queryByText("Đang tải...")).not.toBeInTheDocument();
  });

  it("shows an inline error message when the initial fetch fails", async () => {
    mockFetchTodos.mockRejectedValue(new Error("network down"));

    render(<TodoApp />);

    expect(
      await screen.findByText("Không thể tải danh sách công việc.")
    ).toBeInTheDocument();
    // The list still renders (empty), it does not get stuck loading forever.
    expect(screen.queryByText("Đang tải...")).not.toBeInTheDocument();
  });
});
