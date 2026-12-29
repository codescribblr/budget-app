import { signOut } from "./sign-out";

/** Deletes the login of somebody with no budgets left, and signs them out. Throws with what went wrong. */
export async function deleteLogin(): Promise<void> {
  const response = await fetch("/api/user/delete-account", { method: "DELETE" });
  if (!response.ok) throw new Error((await response.json().catch(() => null))?.error || "Please try again.");
  await signOut();
}
