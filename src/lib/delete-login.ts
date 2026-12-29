import { signOut } from "./sign-out";

/**
 * Deletes the login of somebody with no budgets left, and signs them out. `losing` is every deleted
 * budget the screen said would go for good, by ID. Throws with what went wrong.
 */
export async function deleteLogin(losing: number[]): Promise<void> {
  const response = await fetch("/api/user/delete-account", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ losing }) });
  if (!response.ok) throw new Error((await response.json().catch(() => null))?.error || "Please try again.");
  await signOut();
}
