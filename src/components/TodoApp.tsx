import { useState, useEffect, useCallback, useMemo } from "react";
import { format } from "date-fns";
import { AlertCircle, Clock, CalendarClock, Pencil, Check, X } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { type Todo } from "@/lib/supabase";
import {
  fetchTodos,
  addTodo as addTodoRequest,
  toggleTodo as toggleTodoRequest,
  deleteTodo as deleteTodoRequest,
  updateTodo as updateTodoRequest,
} from "@/lib/todos";
import { parseDueDateVN } from "@/lib/parseDueDate";
import { parseLocalDueDate, classifyDueDate, sortTodosForDisplay, type DueStatus } from "@/lib/dueDateStatus";
import { useAuth } from "@/lib/auth";
import { showError } from "@/utils/toast";

/**
 * Visible label + icon + Tailwind classes for each urgency status that gets
 * a badge. "upcoming" and "none" intentionally have no entry — they render
 * no badge at all (see DueStatusBadge below).
 */
const DUE_STATUS_BADGE: Record<
  Extract<DueStatus, "overdue" | "due-today" | "due-soon">,
  { label: string; icon: typeof AlertCircle; className: string }
> = {
  overdue: {
    label: "Overdue",
    icon: AlertCircle,
    className: "bg-destructive/10 text-destructive",
  },
  "due-today": {
    label: "Due today",
    icon: Clock,
    className: "bg-orange-500/10 text-orange-600 dark:text-orange-400",
  },
  "due-soon": {
    label: "Due soon",
    icon: CalendarClock,
    className: "bg-blue-500/10 text-blue-600 dark:text-blue-400",
  },
};

/**
 * Urgency badge for a single todo. Status is conveyed by visible TEXT
 * ("Overdue" / "Due today" / "Due soon"), not color alone (WCAG 1.4.1) — the
 * icon is purely decorative (`aria-hidden`) and never the sole carrier of
 * meaning. Renders nothing for "upcoming"/"none" (including completed
 * todos, since `classifyDueDate` already returns "none" for those).
 */
function DueStatusBadge({ status }: { status: DueStatus }) {
  if (status === "upcoming" || status === "none") return null;
  const { label, icon: Icon, className } = DUE_STATUS_BADGE[status];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[11px] font-medium",
        className
      )}
    >
      <Icon className="h-3 w-3" aria-hidden="true" />
      {label}
    </span>
  );
}

type Filter = "all" | "active" | "completed";

export default function TodoApp() {
  const { user, signOut } = useAuth();
  const [todos, setTodos] = useState<Todo[]>([]);
  const [input, setInput] = useState("");
  const [dueDateInput, setDueDateInput] = useState("");
  const [dueDateError, setDueDateError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [animateId, setAnimateId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isAdding, setIsAdding] = useState(false);

  // Inline rename state. `editingId` (not an index) tracks which todo row is
  // in edit mode, so it stays correct even if the list is re-sorted/filtered
  // while editing. Only one row can be in edit mode at a time.
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState("");
  const [editError, setEditError] = useState<string | null>(null);
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  // Fetch todos on mount
  useEffect(() => {
    let cancelled = false;

    async function init() {
      try {
        const data = await fetchTodos();
        if (!cancelled) {
          setTodos(data);
        }
      } catch {
        if (!cancelled) {
          const message = "Không thể tải danh sách công việc.";
          setError(message);
          showError(message);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    init();
    return () => {
      cancelled = true;
    };
  }, []);

  const addTodo = useCallback(async () => {
    const text = input.trim();
    if (!text || isAdding) return;

    // Parse the optional due-date phrase. An unparseable non-empty phrase is
    // a validation error, not something to silently drop.
    const dueDatePhrase = dueDateInput.trim();
    let dueDate: Date | null = null;
    if (dueDatePhrase) {
      dueDate = parseDueDateVN(dueDatePhrase);
      if (!dueDate) {
        setDueDateError(
          "Không hiểu ngày này. Thử 'hôm nay', 'ngày mai', hoặc dd/mm/yyyy."
        );
        return;
      }
    }
    setDueDateError(null);

    setIsAdding(true);
    try {
      const data = await addTodoRequest({ text, dueDate });
      setTodos((prev) => [data, ...prev]);
      setInput("");
      setDueDateInput("");
      setAnimateId(data.id);
      setTimeout(() => setAnimateId(null), 300);
    } catch {
      const message = "Không thể thêm công việc mới.";
      setError(message);
      showError(message);
    } finally {
      setIsAdding(false);
    }
  }, [input, dueDateInput, isAdding]);

  const toggleTodo = useCallback(async (id: string, currentCompleted: boolean) => {
    // Optimistic update
    setTodos((prev) =>
      prev.map((t) => (t.id === id ? { ...t, completed: !currentCompleted } : t))
    );

    try {
      await toggleTodoRequest(id, !currentCompleted);
    } catch {
      // Revert on failure
      setTodos((prev) =>
        prev.map((t) => (t.id === id ? { ...t, completed: currentCompleted } : t))
      );
      const message = "Không thể cập nhật công việc.";
      setError(message);
      showError(message);
    }
  }, []);

  const deleteTodo = useCallback(async (id: string) => {
    const previous = todos.find((t) => t.id === id);
    setTodos((prev) => prev.filter((t) => t.id !== id));

    try {
      await deleteTodoRequest(id);
    } catch {
      if (previous) {
        setTodos((prev) => [...prev, previous]);
      }
      const message = "Không thể xóa công việc.";
      setError(message);
      showError(message);
    }
  }, [todos]);

  const startEdit = useCallback(
    (todo: Todo) => {
      // Don't yank the edit UI out from under an in-flight save on another
      // row (can't happen with the current "one row at a time" UI, but this
      // keeps startEdit safe if that ever changes).
      if (isSavingEdit) return;
      setEditingId(todo.id);
      setEditingText(todo.text);
      setEditError(null);
    },
    [isSavingEdit]
  );

  const cancelEdit = useCallback(() => {
    if (isSavingEdit) return;
    setEditingId(null);
    setEditingText("");
    setEditError(null);
  }, [isSavingEdit]);

  const saveEdit = useCallback(
    async (id: string) => {
      if (isSavingEdit) return; // in-flight guard: no double-fire on rapid Enter/click

      const original = todos.find((t) => t.id === id);
      if (!original) {
        setEditingId(null);
        setEditingText("");
        setEditError(null);
        return;
      }

      const trimmed = editingText.trim();
      if (!trimmed) {
        setEditError("Todo text cannot be empty.");
        return;
      }

      // No-op edit: exit without a needless write.
      if (trimmed === original.text) {
        setEditingId(null);
        setEditingText("");
        setEditError(null);
        return;
      }

      setEditError(null);
      setIsSavingEdit(true);

      // Optimistic update, mirroring the toggle/delete pattern.
      setTodos((prev) =>
        prev.map((t) => (t.id === id ? { ...t, text: trimmed } : t))
      );

      try {
        await updateTodoRequest(id, { text: trimmed });
        setEditingId(null);
        setEditingText("");
      } catch {
        // Revert on failure and stay in edit mode (with the attempted text)
        // so the user can retry or cancel instead of losing their edit.
        setTodos((prev) =>
          prev.map((t) => (t.id === id ? { ...t, text: original.text } : t))
        );
        const message = "Không thể cập nhật công việc.";
        setError(message);
        showError(message);
      } finally {
        setIsSavingEdit(false);
      }
    },
    [todos, editingText, isSavingEdit]
  );

  const handleEditKeyDown = (e: React.KeyboardEvent<HTMLInputElement>, id: string) => {
    if (e.key === "Enter") {
      e.preventDefault();
      saveEdit(id);
    } else if (e.key === "Escape") {
      e.preventDefault();
      cancelEdit();
    }
  };

  const filteredTodos = useMemo(
    () =>
      todos.filter((t) => {
        if (filter === "active") return !t.completed;
        if (filter === "completed") return t.completed;
        return true;
      }),
    [todos, filter]
  );

  // Feature 3: sort the (already filter-scoped) list so overdue todos
  // surface first, then due-today, due-soon, upcoming, then no-date —
  // earlier due_date first within each bucket. Applied AFTER the existing
  // status filter so "active"/"completed" keep filtering exactly what they
  // filter today; sorting never changes which todos are shown, only their
  // order.
  const sortedTodos = useMemo(
    () => sortTodosForDisplay(filteredTodos),
    [filteredTodos]
  );

  const activeCount = todos.filter((t) => !t.completed).length;

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") addTodo();
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-lg px-4 py-12">
        <Card className="border-border/40 shadow-lg">
          <CardContent className="py-12 text-center text-muted-foreground">
            Đang tải...
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-lg px-4 py-12">
      <Card className="border-border/40 shadow-lg">
        <CardHeader className="pb-4">
          <div className="flex items-center justify-between">
            <CardTitle className="text-2xl font-bold tracking-tight">
              Todo List
            </CardTitle>
            <div className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground">
                {user?.email}
              </span>
              <Button variant="outline" size="sm" onClick={signOut}>
                Đăng xuất
              </Button>
            </div>
          </div>
          <p className="text-sm text-muted-foreground">
            {todos.length === 0
              ? "Add your first task below"
              : `${activeCount} active · ${todos.length - activeCount} completed`}
          </p>
          {error && (
            <p className="mt-2 rounded bg-destructive/10 px-3 py-1.5 text-xs text-destructive">
              {error}
            </p>
          )}
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Input row */}
          <div className="space-y-1.5">
            <div className="flex gap-2">
              <label htmlFor="todo-text" className="sr-only">
                What needs to be done?
              </label>
              <Input
                id="todo-text"
                placeholder="What needs to be done?"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
                className="flex-1"
              />
              <label htmlFor="todo-due-date" className="sr-only">
                Due date (optional) — e.g. "hôm nay", "ngày mai", dd/mm/yyyy
              </label>
              <Input
                id="todo-due-date"
                placeholder="Due (vd: ngày mai)"
                value={dueDateInput}
                onChange={(e) => {
                  setDueDateInput(e.target.value);
                  if (dueDateError) setDueDateError(null);
                }}
                onKeyDown={handleKeyDown}
                aria-invalid={dueDateError ? true : undefined}
                aria-describedby={dueDateError ? "todo-due-date-error" : undefined}
                className="w-36 shrink-0"
              />
              <Button onClick={addTodo} disabled={!input.trim() || isAdding}>
                {isAdding ? "Adding…" : "Add"}
              </Button>
            </div>
            {dueDateError && (
              <p id="todo-due-date-error" className="text-xs text-destructive">
                {dueDateError}
              </p>
            )}
          </div>

          {/* Filter buttons */}
          <div className="flex gap-1 rounded-lg border bg-muted/30 p-1">
            {(["all", "active", "completed"] as Filter[]).map((f) => (
              <button
                key={f}
                onClick={() => setFilter(f)}
                className={cn(
                  "flex-1 rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
                  filter === f
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {f.charAt(0).toUpperCase() + f.slice(1)}
              </button>
            ))}
          </div>

          {/* Todo list */}
          {filteredTodos.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              {filter === "all"
                ? "No tasks yet. Add one above!"
                : filter === "active"
                  ? "All tasks are completed! 🎉"
                  : "No completed tasks yet."}
            </p>
          ) : (
            <ul className="space-y-1.5">
              {sortedTodos.map((todo) => {
                const isEditing = editingId === todo.id;
                return (
                  <li
                    key={todo.id}
                    className={cn(
                      "group flex items-center gap-3 rounded-lg border px-3 py-2.5 transition-all duration-200",
                      animateId === todo.id && "animate-in fade-in slide-in-from-top-2",
                      todo.completed && "border-muted bg-muted/20"
                    )}
                  >
                    {/* Checkbox */}
                    <button
                      onClick={() => toggleTodo(todo.id, todo.completed)}
                      disabled={isEditing}
                      className={cn(
                        "flex h-5 w-5 shrink-0 items-center justify-center rounded-sm border transition-colors disabled:cursor-not-allowed disabled:opacity-50",
                        todo.completed
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-muted-foreground/30 hover:border-muted-foreground/60"
                      )}
                      aria-label={todo.completed ? "Mark as incomplete" : "Mark as complete"}
                    >
                      {todo.completed && (
                        <svg
                          className="h-3 w-3"
                          fill="none"
                          viewBox="0 0 12 12"
                          stroke="currentColor"
                          strokeWidth={2}
                        >
                          <path d="M2 6l3 3 5-5" />
                        </svg>
                      )}
                    </button>

                    {/* Text + due date, or inline edit form */}
                    <div className="flex-1 min-w-0">
                      {isEditing ? (
                        <div className="space-y-1">
                          <label htmlFor={`edit-todo-${todo.id}`} className="sr-only">
                            Edit todo text
                          </label>
                          <div className="flex items-center gap-1.5">
                            <Input
                              id={`edit-todo-${todo.id}`}
                              autoFocus
                              value={editingText}
                              onChange={(e) => {
                                setEditingText(e.target.value);
                                if (editError) setEditError(null);
                              }}
                              onKeyDown={(e) => handleEditKeyDown(e, todo.id)}
                              disabled={isSavingEdit}
                              aria-invalid={editError ? true : undefined}
                              aria-describedby={editError ? `edit-todo-${todo.id}-error` : undefined}
                              className="h-8 flex-1 text-sm"
                            />
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              className="h-8 w-8 shrink-0"
                              onClick={() => saveEdit(todo.id)}
                              disabled={isSavingEdit}
                              aria-label="Save"
                            >
                              <Check className="h-4 w-4" />
                            </Button>
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              className="h-8 w-8 shrink-0"
                              onClick={cancelEdit}
                              disabled={isSavingEdit}
                              aria-label="Cancel edit"
                            >
                              <X className="h-4 w-4" />
                            </Button>
                          </div>
                          {editError && (
                            <p id={`edit-todo-${todo.id}-error`} className="text-xs text-destructive">
                              {editError}
                            </p>
                          )}
                        </div>
                      ) : (
                        <>
                          <span
                            className={cn(
                              "block text-sm transition-all",
                              todo.completed && "text-muted-foreground line-through"
                            )}
                          >
                            {todo.text}
                          </span>
                          {todo.due_date && (
                            <span className="flex items-center gap-1.5">
                              <span className="text-xs text-muted-foreground">
                                Due {format(parseLocalDueDate(todo.due_date), "dd/MM/yyyy")}
                              </span>
                              <DueStatusBadge status={classifyDueDate(todo)} />
                            </span>
                          )}
                        </>
                      )}
                    </div>

                    {!isEditing && (
                      <>
                        {/* Edit button */}
                        <button
                          onClick={() => startEdit(todo)}
                          className="shrink-0 rounded p-1 text-muted-foreground/40 opacity-0 transition-all hover:bg-accent hover:text-foreground group-hover:opacity-100 focus:opacity-100"
                          aria-label="Edit todo"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>

                        {/* Delete button */}
                        <button
                          onClick={() => deleteTodo(todo.id)}
                          className="shrink-0 rounded p-1 text-muted-foreground/40 opacity-0 transition-all hover:bg-destructive/10 hover:text-destructive group-hover:opacity-100 focus:opacity-100"
                          aria-label="Delete task"
                        >
                          <svg
                            className="h-4 w-4"
                            fill="none"
                            viewBox="0 0 16 16"
                            stroke="currentColor"
                            strokeWidth={1.5}
                          >
                            <path d="M4 4l8 8M12 4l-8 8" />
                          </svg>
                        </button>
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      {/* Footer stats */}
      {todos.length > 0 && (
        <p className="mt-3 text-center text-xs text-muted-foreground">
          {todos.length} task{todos.length !== 1 ? "s" : ""} total
        </p>
      )}
    </div>
  );
}