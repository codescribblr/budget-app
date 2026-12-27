import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

it("stays hidden on the live site", async () => {
  vi.stubEnv("NODE_ENV", "production");
  const { default: Layout } = await import("@/app/(dashboard)/new/subscriptions/layout");
  expect(() => Layout({ children: null })).toThrow(/404/);
});

it("shows on a developer's own computer", async () => {
  vi.stubEnv("NODE_ENV", "development");
  const { showSubscriptions } = await import("../release");
  expect(showSubscriptions).toBe(true);
});
