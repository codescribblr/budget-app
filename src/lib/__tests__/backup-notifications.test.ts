import { beforeEach, describe, expect, it, vi } from "vitest";
import { exportAccountDataForAccount, importAccountDataForAccount, importUserDataFromFile, type UserBackupData } from "../backup-utils";

// An API key's restore uses the server's database client, which can change every
// member's notifications. Only the filters on each query keep it to one person's.
const BUDGET = 101;
const ME = "11111111-1111-4111-8111-111111111111";
const THEM = "22222222-2222-4222-8222-222222222222";
const db = vi.hoisted(() => ({ sent: [] as { method: string; params: URLSearchParams; rows: Record<string, unknown>[] }[] }));

vi.mock("../supabase/server", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  const answer = async (input: unknown, init: RequestInit = {}) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/notifications")) db.sent.push({ method: init.method ?? "GET", params: url.searchParams, rows: init.body ? JSON.parse(String(init.body)) : [] });
    return Response.json(new Headers(init.headers).get("accept")?.includes("pgrst.object") ? { id: BUDGET, owner_id: ME } : []);
  };
  return { createServiceRoleClient: () => createClient("https://db.test", "server-key", { global: { fetch: answer as typeof fetch } }) };
});
vi.mock("../supabase-queries", async () => ({
  getAuthenticatedUser: async () => ({ supabase: (await import("../supabase/server")).createServiceRoleClient(), user: { id: "11111111-1111-4111-8111-111111111111" } }),
}));
vi.mock("../account-context", () => ({ getActiveAccountId: async () => 101, userHasAccountWriteAccess: async () => true, userHasOwnAccount: async () => true }));

const saved = (user_id: string, title: string, budget_account_id = BUDGET) => ({ id: 1, user_id, budget_account_id, title, notification_type_id: "import_completed" });
const backup = (notifications?: object[]) => ({ version: "2.4", created_at: "2026-12-28", notifications }) as unknown as UserBackupData;
const all = (data: UserBackupData) => importAccountDataForAccount(BUDGET, ME, data);
const chosen = (data: UserBackupData) => importUserDataFromFile(data, { selectedTypes: ["notifications"] });
const deleted = () => db.sent.filter(({ method }) => method === "DELETE").map(({ params }) => [params.get("budget_account_id"), params.get("user_id")]);
const added = () => db.sent.filter(({ method }) => method === "POST").flatMap(({ rows }) => rows.map((row) => [row.user_id, row.budget_account_id, row.title]));

describe("a person's notifications in a backup", () => {
  beforeEach(() => { db.sent = []; });

  it("are the only ones saved", async () => {
    await exportAccountDataForAccount(BUDGET, ME);
    expect(db.sent.map(({ params }) => [params.get("budget_account_id"), params.get("user_id")])).toEqual([[`eq.${BUDGET}`, `eq.${ME}`]]);
  });

  describe.each([["a full restore", all], ["a restore of chosen data", chosen]])("in %s", (_, restore) => {
    it("replace their own, and leave out another member's", async () => {
      await restore(backup([saved(ME, "Mine"), saved(THEM, "Theirs")]));
      expect(deleted()).toEqual([[`eq.${BUDGET}`, `eq.${ME}`]]);
      expect(added()).toEqual([[ME, BUDGET, "Mine"]]);
    });

    it("stay as they are when the backup only has another member's", async () => {
      await restore(backup([saved(THEM, "Theirs")]));
      expect([deleted(), added()]).toEqual([[], []]);
    });

    it("come along when a backup is moved to another budget", async () => {
      await restore(backup([saved(THEM, "Old sign-in", 7)]));
      expect(deleted()).toEqual([[`eq.${BUDGET}`, `eq.${ME}`]]);
      expect(added()).toEqual([[ME, BUDGET, "Old sign-in"]]);
    });
  });

  it("stay as they are when an older backup has none saved", async () => {
    await all(backup());
    expect([deleted(), added()]).toEqual([[], []]);
  });
});
