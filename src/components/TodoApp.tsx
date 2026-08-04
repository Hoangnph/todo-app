import { useState, useEffect, useCallback } from "react";
import { format } from "date-fns";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { type Todo } from "@/lib/supabase";
import { fetchTodos, addTodo as addTodoRequest, toggleTodo as toggleTodoRequest, deleteTodo as deleteTodoRequest } from "@/lib/todos";
import { parseDueDateVN } from "@/lib/parseDueDate";
import { useAuth } from "@/lib/auth";
import { showError } from "@/utils/toast";

type Filter = "all" | "active" | "completed";

/** Parse a "YYYY-MM-DD" due_date string as a LOCAL date (not UTC midnight),
 * so display never shifts a day for users east of UTC. */
function parseLocalDate(dateStr: string): Date {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(y, m - 1, d);
}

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

  const filteredTodos = todos.filter((t) => {
    if (filter === "active") return !t.completed;
    if (filter === "completed") return t.completed;
    return true;
  });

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
              {filteredTodos.map((todo) => (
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
                    className={cn(
                      "flex h-5 w-5 shrink-0 items-center justify-center rounded-sm border transition-colors",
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

                  {/* Text + due date */}
                  <div className="flex-1 min-w-0">
                    <span
                      className={cn(
                        "block text-sm transition-all",
                        todo.completed && "text-muted-foreground line-through"
                      )}
                    >
                      {todo.text}
                    </span>
                    {todo.due_date && (
                      <span className="text-xs text-muted-foreground">
                        Due {format(parseLocalDate(todo.due_date), "dd/MM/yyyy")}
                      </span>
                    )}
                  </div>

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
                </li>
              ))}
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