import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { ExternalApiContext } from "../external-api/types";

const mocks = vi.hoisted(() => ({ from: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createServiceRoleClient: () => ({ from: mocks.from }) }));
vi.mock("@/lib/external-api/auth", () => ({
  authenticateApiKeyRequest: async (): Promise<ExternalApiContext> => ({ apiKeyId: "key", keyName: "Key", budgetAccountId: 101, createdBy: "me", permissions: ["reports:read", "reports:write"] }),
  logApiKeyUsage: async () => {},
}));
vi.mock("@/lib/external-api/rate-limiter", async (original) => ({ ...(await original<object>()), checkExternalApiRateLimit: async () => {} }));
vi.mock("@/lib/agents/actions", () => ({ recordAction: (_context: unknown, _tool: string, _request: object, run: () => unknown) => run() }));
import { GET, POST } from "@/app/api/v1/retirement/forecast-settings/route";

type Plan = { user_id: string; settings: Record<string, unknown>; revision: number };
let plans: Plan[];
/** Runs once, between reading the plan and saving it. */
let meanwhile: (() => void) | null;

/** A stand-in for the one table a plan may be in. Like the real one, each save gives it a new revision. */
function table(name: string) {
  if (name !== "forecast_settings") throw new Error(`Plans aren't kept in ${name}`);
  const filters: [string, unknown][] = [];
  let change: Partial<Plan> | null = null;
  const found = () => plans.filter((plan) => filters.every(([column, value]) => plan[column as keyof Plan] === value));
  const query = {
    select: () => query,
    eq: (column: string, value: unknown) => { filters.push([column, value]); return query; },
    maybeSingle: async () => {
      const data = structuredClone(found()[0] ?? null);
      meanwhile?.();
      meanwhile = null;
      return { data, error: null };
    },
    update: (values: Partial<Plan>) => { change = values; return query; },
    insert: async (row: Plan) => {
      if (plans.some((plan) => plan.user_id === row.user_id)) return { error: { code: "23505" } };
      plans.push({ ...row, revision: 1 });
      return { error: null };
    },
    then: (done: (answer: object) => unknown) => {
      const rows = found();
      for (const row of rows) Object.assign(row, change, { revision: row.revision + 1 });
      return Promise.resolve({ data: rows, error: null }).then(done);
    },
  };
  return query;
}

const url = "https://jarback.test/api/v1/retirement/forecast-settings";
const read = async () => (await (await GET(new NextRequest(url))).json()).data;
const save = (body: unknown) => POST(new NextRequest(url, { method: "POST", body: JSON.stringify(body) }));
const mine = () => plans.find((plan) => plan.user_id === "me")?.settings;

const events = [{ id: "a", type: "windfall", year: 2030, amount: 50_000 }];
const saved = { retirement_age: 65, timeline_events: events, retirement_monthly_spending: 4000, excluded_asset_ids: [3] };
const partner = { user_id: "partner", settings: { retirement_age: 50 }, revision: 1 };

beforeEach(() => {
  mocks.from.mockReset().mockImplementation(table);
  plans = [structuredClone(partner), { user_id: "me", settings: structuredClone(saved), revision: 1 }];
  meanwhile = null;
});

describe("the retirement plan in the external API", () => {
  it("is the one the app uses, for the person who made the key", async () => {
    expect(await read()).toEqual(saved);
    plans = [partner];
    expect(await read()).toEqual({});
  });

  it("keeps everything that wasn't sent", async () => {
    expect((await save({ retirement_age: 62, inflation_rate: 3 })).status).toBe(200);
    expect(mine()).toEqual({ ...saved, retirement_age: 62, inflation_rate: 3 });
    expect(await read()).toEqual(mine());
    expect(plans[0]).toEqual(partner);
  });

  it("leaves settings it doesn't know alone, even when they're sent", async () => {
    expect((await save({ retirement_monthly_spending: 1, something_else: 2 })).status).toBe(200);
    expect(mine()).toEqual(saved);
  });

  it("starts a plan for somebody without one", async () => {
    plans = [];
    await save({ retirement_age: 62 });
    expect(mine()).toEqual({ retirement_age: 62 });
  });

  it("keeps a change that was made in the app at the same moment", async () => {
    meanwhile = () => Object.assign(plans[1], { settings: { ...saved, retirement_monthly_spending: 5000 }, revision: 2 });
    await save({ retirement_age: 62 });
    expect(mine()).toEqual({ ...saved, retirement_monthly_spending: 5000, retirement_age: 62 });

    plans = [];
    meanwhile = () => plans.push({ user_id: "me", settings: { ...saved }, revision: 1 });
    await save({ retirement_age: 62 });
    expect(mine()).toEqual({ ...saved, retirement_age: 62 });
  });

  it("refuses what the app would refuse, and saves nothing", async () => {
    for (const body of [null, [], "plan", { retirement_age: 200 }, { retirement_age: "62" }, { social_security_start_age: 50 }, { distribution_type: "other" }, { timeline_events: "none" }, { repeatable_events: {} }])
      expect((await save(body)).status, JSON.stringify(body)).toBe(400);
    expect(mine()).toEqual(saved);
  });
});
