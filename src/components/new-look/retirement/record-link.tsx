import Link from "next/link";
import type { Named } from "@/lib/retirement/insights";
import { inBudget } from "@/lib/tab-budget";
import { useBudget } from "../budget-context";

/** To a loan or an investment, in the budget it belongs to. */
export function RecordLink({ kind, record, children }: { kind: "loans" | "investments"; record: Named; children: React.ReactNode }) {
  const path = `/new/${kind}/${record.id}`;
  return <Link href={record.budgetId === useBudget().data?.identity.activeAccountId ? path : inBudget(path, record.budgetId)}>{children}</Link>;
}
