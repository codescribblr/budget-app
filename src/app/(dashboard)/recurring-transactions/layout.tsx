import { redirect } from "next/navigation";
import { getActiveAccountId } from "@/lib/account-context";
import { systemOf } from "@/lib/recurring-charges/store";
import { createServiceRoleClient } from "@/lib/supabase/server";

/** A budget that moved has nothing to do on the old pages. Old links and alerts land on the new ones. */
export default async function Layout({ children }: { children: React.ReactNode }) {
  const budgetId = await getActiveAccountId();
  if (budgetId && (await systemOf(createServiceRoleClient(), budgetId)) === "new") redirect("/new/subscriptions");
  return children;
}
