import { describe, expect, it } from "vitest";
import { accountUpdateTime } from "../account-update-time";

describe("account update times", () => {
  const now = Date.parse("2026-12-23T12:00:00Z");
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;

  it.each([
    [-30_000, "Just now"],
    [minute - 1, "Just now"],
    [minute, "1 min ago"],
    [20 * minute, "20 min ago"],
    [hour - 1, "59 min ago"],
    [hour, "1 hour ago"],
    [day - 1, "23 hours ago"],
    [day, "1 day ago"],
    [6 * day, "6 days ago"],
    [7 * day, "1 week ago"],
    [21 * day, "3 weeks ago"],
    [28 * day, "4 weeks ago"],
    [30 * day, "1 month ago"],
    [365 * day, "1 year ago"],
  ] as const)("formats %i ms as %s", (elapsed, expected) => {
    expect(accountUpdateTime(now - elapsed, now)).toBe(expected);
  });

  it("uses the actual instant across time zones and updates as time passes", () => {
    const saved = Date.parse("2026-12-23T06:59:30-05:00");
    expect(accountUpdateTime(saved, now)).toBe("Just now");
    expect(accountUpdateTime(saved, now + minute)).toBe("1 min ago");
  });

  it("omits invalid or implausibly future times", () => {
    expect(accountUpdateTime(NaN, now)).toBeNull();
    expect(accountUpdateTime(now + hour, now)).toBeNull();
  });
});
