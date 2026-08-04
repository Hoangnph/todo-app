import { createClient } from "@supabase/supabase-js";

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error(
    "Missing VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY environment variables"
  );
}

export const supabase = createClient(supabaseUrl, supabaseAnonKey);

export type Todo = {
  id: string;
  text: string;
  completed: boolean;
  created_at: string;
  due_date: string | null; // "YYYY-MM-DD" (Postgres `date`, returned as an ISO date string by supabase-js). Never format via Date.toISOString() — see supabase/migrations/0001_add_due_date.sql.
  user_id: string;
};