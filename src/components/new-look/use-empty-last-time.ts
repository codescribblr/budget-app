"use client";
import { useEffect, useState } from "react";

const read = (key: string) => {
  try { return localStorage.getItem(key) === "1"; } catch { return false; }
};

/**
 * Whether a card had nothing to show last time in this browser. Someone it was empty for
 * doesn't need to watch it load and disappear. `empty` is null until that's known.
 */
export function useEmptyLastTime(name: string, budgetId: number, empty: boolean | null) {
  const key = `${name}:${budgetId}`;
  const [last] = useState(() => read(key));
  useEffect(() => {
    if (empty === null) return;
    try {
      if (empty) localStorage.setItem(key, "1");
      else localStorage.removeItem(key);
    } catch { /* It shows a loading card next time. */ }
  }, [key, empty]);
  return last;
}
