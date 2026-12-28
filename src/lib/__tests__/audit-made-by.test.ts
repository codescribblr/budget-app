import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ insert: vi.fn() }));
vi.mock("@/lib/supabase-queries", () => ({ getAuthenticatedUser: async () => ({ user: { id: "person" }, supabase: { from: () => ({ insert: mocks.insert }) } }) }));
vi.mock("@/lib/account-context", () => ({ getActiveAccountId: async () => 1 }));

import { logAccountBalanceChange, logCreditCardBalanceChange } from "@/lib/audit/account-balance-audit";
import { logBalanceChange, logBalanceChanges } from "@/lib/audit/category-balance-audit";
import { runWithExternalApiOverride } from "@/lib/external-api-overrides";

beforeEach(() => mocks.insert.mockReset().mockResolvedValue({ error: null }));

async function changeEverything() {
  await logBalanceChange(1, 1, 2, "manual_edit");
  await logBalanceChanges([{ categoryId: 1, oldBalance: 1, newBalance: 2, changeType: "manual_edit" }]);
  await logAccountBalanceChange(1, 1, 2, "manual_edit");
  await logCreditCardBalanceChange(1, 1, 2, "manual_edit");
  return mocks.insert.mock.calls.flatMap(([rows]) => rows);
}

it("says an agent made a change that came through our API", async () => {
  const rows = await runWithExternalApiOverride({ auth: { userId: "person", supabase: {} as never }, accountId: 1 }, changeEverything);
  expect(rows.map((row) => row.made_by)).toEqual(["agent", "agent", "agent", "agent"]);
});

it("leaves the rest to the database, which knows if a person was signed in", async () => {
  const rows = await changeEverything();
  expect(rows).toHaveLength(4);
  for (const row of rows) expect(row).not.toHaveProperty("made_by");
});
