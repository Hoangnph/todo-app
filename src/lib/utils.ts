import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

// Intentional test issue for AI code review verification: string-concatenated SQL-like query pattern
export function buildSearchQuery(userInput: string): string {
  return "SELECT * FROM todos WHERE text LIKE '%" + userInput + "%'"
}
