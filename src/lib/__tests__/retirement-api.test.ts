import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";
const mocks = vi.hoisted(() => ({ auth: vi.fn(), guard: vi.fn(), budgets: vi.fn(), rpc: vi.fn() }));
vi.mock("@/lib/supabase-queries", () => ({ getAuthenticatedUser: mocks.auth }));
vi.mock("@/lib/net-worth-api-guard", () => ({ requireRetirementPlanningNetWorthAccess: mocks.guard }));
vi.mock("@/lib/load-forecast-budgets", () => ({ loadForecastBudgets: mocks.budgets }));
import { GET, PATCH } from "@/app/api/new/retirement/route";

type Row = Record<string, unknown>;
const today = new Date().toISOString().slice(0, 10);
const revision = "11111111-1111-4111-8111-111111111111";
const home = { id: 7, incomeStreams: [{ include_in_budget: true, linked_non_cash_asset_id: null }], assets: [] };
const rentals = { id: 8, incomeStreams: [{ include_in_budget: true, linked_non_cash_asset_id: 3 }], assets: [{ id: 3, asset_type: "real_estate", current_value: 200_000 }] };
/** A stand-in database. `fails` names a table that can't be read. */
function database(tables: Record<string, Row[]>, fails?: string) {
  const asked: { table: string; column: string; value: unknown }[] = [];
  const from = (table: string) => {
    let rows = tables[table] ?? [];
    const answer = () => (fails === table ? { data: null, error: { message: "database failure" } } : { data: rows, error: null });
    const query = {
      select: () => query, order: () => query, gte: () => query, lt: () => query,
      eq: (column: string, value: unknown) => { asked.push({ table, column, value }); rows = rows.filter((row) => row[column] === value); return query; },
      range: async () => answer(),
      maybeSingle: async () => { const { data, error } = answer(); return { data: data?.[0] ?? null, error }; },
    };
    return query;
  };
  mocks.auth.mockResolvedValue({ supabase: { from, rpc: mocks.rpc }, user: { id: "me" } });
  return asked;
}
const open = (day = today) => GET(new NextRequest(`http://localhost/api/new/retirement?today=${day}`));
const save = (body: unknown) => PATCH(new NextRequest("http://localhost/api/new/retirement", { method: "PATCH", body: JSON.stringify(body) }));

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.guard.mockResolvedValue(null);
  mocks.budgets.mockResolvedValue({ budgets: [home], budgetCount: 2 });
});

describe("opening the page", () => {
  it("answers with their own plan, birth year and the budgets that count", async () => {
    const asked = database({
      user_profiles: [{ user_id: "me", birth_year: 1982, revision }, { user_id: "partner", birth_year: 1950 }],
      forecast_settings: [{ user_id: "partner", settings: { retirement_age: 50 } }, { user_id: "me", settings: { retirement_age: 63 }, revision }],
    });
    expect(await (await open()).json()).toEqual({ budgets: [home], budgetCount: 2, userId: "me", birthYear: 1982, profileRevision: revision, plan: { retirement_age: 63 }, planRevision: revision, spending: null });
    // Spending is only ever read from a budget that counts.
    expect(asked.filter(({ table }) => table === "transactions" || table === "categories").map(({ value }) => value)).toEqual([7, 7]);
  });
  it("leaves a budget that only runs rentals out of what it costs to live", async () => {
    mocks.budgets.mockResolvedValue({ budgets: [home, rentals], budgetCount: 2 });
    const asked = database({});
    expect((await (await open()).json()).budgets).toHaveLength(2);
    expect(asked.filter(({ table }) => table === "transactions").map(({ value }) => value)).toEqual([7]);
  });
  it("opens for somebody who hasn't saved anything", async () => {
    database({});
    expect(await (await open()).json()).toMatchObject({ birthYear: null, profileRevision: null, plan: null, planRevision: null });
  });
  it("works without the spending, but not without the plan", async () => {
    database({}, "transactions");
    expect((await open()).status).toBe(200);
    database({}, "forecast_settings");
    expect((await open()).status).toBe(500);
    database({});
    mocks.budgets.mockRejectedValue(new Error("database failure"));
    expect((await open()).status).toBe(500);
  });
  it("refuses a wrong day, and anybody without the feature", async () => {
    database({});
    expect((await open("2019-01-01")).status).toBe(400);
    mocks.guard.mockImplementation(async () => NextResponse.json({ error: "Premium subscription required." }, { status: 403 }));
    expect([(await open()).status, (await save({})).status]).toEqual([403, 403]);
    expect(mocks.budgets).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});

describe("saving the plan", () => {
  beforeEach(() => void database({}));
  it("sends back the whole plan with the change in it, and the version it started from", async () => {
    const events = [{ id: "a", type: "windfall", year: 2030, amount: 50_000 }];
    database({ forecast_settings: [{ user_id: "partner", settings: { forecast_age: 70 } }, { user_id: "me", settings: { retirement_age: 65, rmd_age: 73, timeline_events: events }, revision }] });
    mocks.rpc.mockResolvedValue({ data: { status: "saved", record: { settings: { retirement_age: 63 }, revision } }, error: null });
    const response = await save({ settings: { retirement_age: 63 }, expectedRevision: revision, expectedUserId: "me" });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ settings: { retirement_age: 63 }, revision });
    // All of it goes back, with only the change different.
    expect(mocks.rpc).toHaveBeenCalledWith("save_personal_preferences", { p_kind: "forecast", p_revision: revision, p_patch: { settings: { retirement_age: 63, rmd_age: 73, timeline_events: events } }, p_type_id: null });
  });
  it("doesn't save anything when the plan it would add to can't be read", async () => {
    database({}, "forecast_settings");
    expect((await save({ settings: { retirement_age: 63 }, expectedRevision: revision, expectedUserId: "me" })).status).toBe(500);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("doesn't overwrite a plan that changed somewhere else", async () => {
    mocks.rpc.mockResolvedValue({ data: { status: "conflict", latest: { settings: {}, revision: "other" } }, error: null });
    const response = await save({ settings: { retirement_age: 63 }, expectedRevision: revision, expectedUserId: "me" });
    expect([response.status, (await response.json()).code]).toEqual([409, "STALE_RECORD"]);
  });
  it("refuses what doesn't make sense before it reaches the database", async () => {
    for (const body of [null, {}, { settings: {} }, { settings: { retirement_age: 12 } }, { settings: { anything: 1 } }, { settings: { timeline_events: [{ id: "a", type: "windfall", year: 2030, amount: -5 }] } }])
      expect((await save(body && { expectedRevision: revision, expectedUserId: "me", ...body })).status).toBe(400);
    // Without these it would skip the check for a newer plan.
    expect((await save({ settings: { retirement_age: 63 } })).status).toBe(400);
    expect((await save({ settings: { retirement_age: 63 }, expectedRevision: null, expectedUserId: "partner" })).status).toBe(409);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
