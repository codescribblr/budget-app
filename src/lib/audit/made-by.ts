import { getExternalApiAuthOverride } from "../external-api-overrides";

/**
 * Marks a balance change that came through our API: an AI agent, or an app using a key.
 * Those requests don't sign in to the database, so it can't tell. It works out the rest
 * by itself (migration 177).
 */
export function changeMadeBy(): { made_by?: "agent" } {
  return getExternalApiAuthOverride() ? { made_by: "agent" } : {};
}
