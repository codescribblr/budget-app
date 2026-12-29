"use client";
import { useEffect } from "react";
import { useSearchParams } from "next/navigation";
import { followBudgetLink } from "@/lib/tab-budget";

/** Opens the budget a link names when it's followed inside the app. A link opened fresh is handled before the page starts. */
export function BudgetLinks() {
  const budget = useSearchParams().get("budget");
  useEffect(() => { if (budget !== null) followBudgetLink(); }, [budget]);
  return null;
}
