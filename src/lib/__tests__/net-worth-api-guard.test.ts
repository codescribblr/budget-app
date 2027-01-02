import { beforeEach, expect, it, vi } from "vitest";
import { requireRetirementPlanningNetWorthAccess as access } from "../net-worth-api-guard";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), active: vi.fn(), subscription: vi.fn() }));
vi.mock("@/lib/supabase-queries", () => ({ getAuthenticatedUser: mocks.auth }));
vi.mock("@/lib/account-context", () => ({ getActiveAccountId: mocks.active }));
vi.mock("@/lib/subscription-utils", () => ({
  getUserSubscription: mocks.subscription,
  isPremiumUser: (subscription: { tier: string }) => subscription.tier === "premium",
}));

const flag = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: vi.fn() };
const from = vi.fn(() => flag);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.mockResolvedValue({ supabase: { from } });
  mocks.active.mockResolvedValue(17);
  mocks.subscription.mockResolvedValue({ tier: "premium" });
  flag.maybeSingle.mockResolvedValue({ data: { enabled: true }, error: null });
});

it("checks the subscription and switch for the same open budget on every request", async () => {
  expect(await access()).toBeNull();
  expect(mocks.active).toHaveBeenCalledTimes(1);
  expect(mocks.subscription).toHaveBeenCalledWith(17);
  expect(from).toHaveBeenCalledWith("user_feature_flags");
  expect(flag.eq).toHaveBeenCalledWith("account_id", 17);
  expect(flag.eq).toHaveBeenCalledWith("feature_name", "retirement_planning");

  flag.maybeSingle.mockResolvedValueOnce({ data: { enabled: false }, error: null });
  expect(await (await access())?.json()).toMatchObject({ code: "FEATURE_DISABLED" });
  mocks.subscription.mockResolvedValueOnce({ tier: "free" });
  expect(await (await access())?.json()).toMatchObject({ code: "PREMIUM_REQUIRED" });
});

it("doesn't check features without a person and an open budget", async () => {
  mocks.auth.mockRejectedValueOnce(new Error("Unauthorized"));
  expect((await access())?.status).toBe(401);
  mocks.active.mockResolvedValueOnce(null);
  expect((await access())?.status).toBe(400);
  expect(from).not.toHaveBeenCalled();
  expect(mocks.subscription).not.toHaveBeenCalled();
});

it("fails closed when the feature setting is missing or unreadable", async () => {
  flag.maybeSingle.mockResolvedValueOnce({ data: null, error: null });
  expect((await access())?.status).toBe(403);
  flag.maybeSingle.mockResolvedValueOnce({ data: null, error: new Error("Unavailable") });
  await expect(access()).rejects.toThrow("Unavailable");
});
