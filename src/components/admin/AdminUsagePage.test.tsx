import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { UsageReport } from "@/lib/usage/report";
import { AdminUsagePage, Answers, requestUsage } from "./AdminUsagePage";

const report: UsageReport = {
  firstDay: "2026-12-28", started: "2026-12-28T12:00:00Z", people: 1, cameBack: 0, activeDays: 1,
  visits: { all: 1, phone: 1, desktop: 0, modern: 1, classic: 1 },
  days: [{ day: "2026-12-28", phone: 1, desktop: 0 }],
  pages: [{ page: "/new/settings/notifications", people: 1, opens: 1, firsts: 1, minutes: 2 }],
  next: [], taps: [], trouble: [], features: [], flows: {}, setups: [],
  envelopes: { looks: 1, people: 1, opened: 1, withoutBuying: 0 },
  changes: [{ kind: "envelopes", who: "person", times: 16 }], requests: { agents: 0, apps: 0 },
  mine: [{ category_id: 1, name: "Bills", looks: 1, purchases: 2, last_looked: null }],
};

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("usage details", () => {
  it("keeps native filters available while loading and explains the different audience and time zone", () => {
    const html = renderToStaticMarkup(<AdminUsagePage />);
    expect(html.match(/<select/g)).toHaveLength(2);
    expect(html).toContain("Everyone but me");
    expect(html).toContain("local calendar days");
    expect(html).toContain("UTC and excludes admins by default");
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain("nl-skeleton");
  });

  it("labels local days across years and separates shared changes from distinct people", () => {
    const html = renderToStaticMarkup(<Answers days={7} data={report} zone="America/New_York" />);
    expect(html).toContain("Dec 28, 2026 – Jan 3, 2027 · America/New_York");
    expect(html).toContain("Balance changes by source");
    expect(html).toContain("Manual");
    expect(html).toContain("whole budget’s purchases");
    expect(html).not.toContain("all about them");
  });

  it("ignores a late body after switching the audience, even if the new request fails", async () => {
    vi.useFakeTimers();
    const show = vi.fn();
    let deliver!: (data: UsageReport) => void;
    const json = vi.fn(() => new Promise<UsageReport>(resolve => { deliver = resolve; }));
    const fetch = vi.fn().mockResolvedValueOnce({ ok: true, json }).mockResolvedValueOnce({ ok: false });
    vi.stubGlobal("fetch", fetch);
    const stop = requestUsage("7", "everyone", show);
    await vi.advanceTimersByTimeAsync(0);
    expect(json).toHaveBeenCalledOnce();
    stop();
    requestUsage("30", "others", show);
    expect(fetch.mock.calls[1][0]).toContain("days=30&who=others&zone=");
    deliver(report);
    await vi.advanceTimersByTimeAsync(50_000);
    expect(show).toHaveBeenCalledExactlyOnceWith("failed");
  });

  it("times out a stalled request and accepts a successful retry", async () => {
    vi.useFakeTimers();
    const show = vi.fn();
    const fetch = vi.fn().mockReturnValueOnce(new Promise(() => {})).mockResolvedValueOnce(Response.json(report));
    vi.stubGlobal("fetch", fetch);
    requestUsage("30", "everyone", show);
    await vi.advanceTimersByTimeAsync(45_000);
    expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
    expect(show).toHaveBeenCalledExactlyOnceWith("failed");
    requestUsage("30", "everyone", show);
    await vi.advanceTimersByTimeAsync(50_000);
    expect(show).toHaveBeenCalledTimes(2);
    expect(show).toHaveBeenLastCalledWith({ data: report, zone: Intl.DateTimeFormat().resolvedOptions().timeZone });
  });
});
