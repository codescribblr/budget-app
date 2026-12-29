import { expect, it, vi } from "vitest";
import { exportAccountDataForAccount } from "../backup-utils";

const BUDGET = 101;
const ME = "11111111-1111-4111-8111-111111111111";
const sent = vi.hoisted(() => [] as { table: string; params: URLSearchParams }[]);
vi.mock("../supabase/server", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  const answer = async (input: unknown, init: RequestInit = {}) => {
    const url = new URL(String(input));
    sent.push({ table: url.pathname.split("/").at(-1)!, params: url.searchParams });
    return Response.json(new Headers(init.headers).get("accept")?.includes("pgrst.object") ? { id: BUDGET, owner_id: ME } : []);
  };
  return { createServiceRoleClient: () => createClient("https://db.test", "server-key", { global: { fetch: answer as typeof fetch } }) };
});

// The server's database client can read every member's. Only the filters on each query keep a backup to one person's.
it("a backup only has the chats and notifications of the person who makes it", async () => {
  await exportAccountDataForAccount(BUDGET, ME);
  for (const [table, budget] of [["notifications", "budget_account_id"], ["ai_conversations", "account_id"]])
    expect(sent.filter((one) => one.table === table).map(({ params }) => [params.get(budget), params.get("user_id")]), table).toEqual([[`eq.${BUDGET}`, `eq.${ME}`]]);
});
