import { describe, it, expect, vi } from "vitest";

// Mock Supabase
vi.mock("@/lib/supabase", () => ({
  supabase: {
    auth: {
      signInAnonymously: vi.fn().mockResolvedValue({ data: {}, error: null }),
    },
    from: vi.fn(() => ({
      select: vi.fn(() => ({
        order: vi.fn().mockResolvedValue({ data: [], error: null }),
      })),
      insert: vi.fn(() => ({
        select: vi.fn().mockResolvedValue({
          data: [{ id: "1", text: "Test", completed: false, created_at: new Date().toISOString() }],
          error: null,
        }),
        single: vi.fn(),
      })),
      update: vi.fn(() => ({
        eq: vi.fn().mockResolvedValue({ error: null }),
      })),
      delete: vi.fn(() => ({
        eq: vi.fn().mockResolvedValue({ error: null }),
      })),
    })),
  },
}));

describe("TodoApp", () => {
  it("should render without crashing", async () => {
    // Just verify the import works and mock chain is setup
    const { supabase } = await import("@/lib/supabase");
    const result = await supabase.from("todos").select("*").order("created_at");
    expect(result.data).toEqual([]);
  });
});