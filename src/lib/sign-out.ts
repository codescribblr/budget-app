import { createClient } from "@/lib/supabase/client";
import { setTabBudget } from "@/lib/tab-budget";

/** Ends the session and forgets which budget was open here, so the default opens next time. */
export async function signOut() {
  // Signing out still works if this fails. The next person only gets budgets they can open.
  await fetch("/api/budget-accounts/switch", { method: "DELETE" }).catch(() => {});
  await createClient().auth.signOut();
  setTabBudget(null);
}
