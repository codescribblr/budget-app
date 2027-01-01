import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Reliability } from "@/components/admin/reports/Reliability";
import { followUp, issueName, writeFailureRate, type ReliabilityReport } from "../reliability";

const empty = {
  writes: 0, failedWrites: 0, failedLoads: 0, affectedPeople: 0, slowWrites: 0, timedWrites: 0,
  js: 0, network: 0, client: 0, server: 0, other: 0,
  feedback: { problem: 0, missing: 0, suggestion: 0, positive: 0, helpful: 0, unhelpful: 0 },
};
const blank: ReliabilityReport = { current: empty, previous: empty, issues: [], devices: [], releases: [], slowActions: [] };
const lastSeen = "2026-11-20T14:30:00Z";
const issue: ReliabilityReport["issues"][number] = {
  category: "server", page: "/new/goals", target: "POST /api/goals", status: 503, kind: null,
  count: 5, previousCount: 2, people: 3, phone: 1, lastSeen, lastRelease: "r-120-1-0123456789ab",
};

describe("reliability report", () => {
  it("uses only observed writes as the denominator, including rare failures", () => {
    expect(writeFailureRate({ ...empty, failedLoads: 9 } as typeof empty)).toBe("—");
    expect(writeFailureRate({ ...empty, writes: 8 })).toBe("0%");
    expect(writeFailureRate({ writes: 8, failedWrites: 1 })).toBe("12.5%");
    expect(writeFailureRate({ writes: 10_000, failedWrites: 1 })).toBe("<0.1%");
    expect(writeFailureRate({ writes: 10_000, failedWrites: 9999 })).toBe(">99.9%");
  });

  it("recommends a concrete next step for the top issue, including network and browser failures", () => {
    const advice = (change: Partial<typeof issue>) => followUp({ ...blank, issues: [{ ...issue, ...change }] });
    expect(advice({})).toContain("HTTP 503) affected 3 people. Check server logs");
    expect(advice({ category: "client", status: 409 })).toContain("two tabs");
    expect(advice({ category: "network", status: 0 })).toContain("dropped connection");
    expect(advice({ category: "js", kind: "chunkloaderror", status: null, target: null })).toContain("older tabs");
    expect(issueName({ ...issue, category: "js", kind: "unknown" })).toBe("JavaScript error");
  });

  it("doesn't call missing data healthy and highlights feedback even with no failed requests", () => {
    const html = renderToStaticMarkup(<Reliability report={blank} />);
    expect(html).toContain("No writes were recorded");
    expect(html).toContain("No successful writes were timed");
    expect(html).not.toMatch(/NaN|Infinity|0%/);
    expect(followUp({ ...blank, current: { ...empty, feedback: { ...empty.feedback, missing: 2 } } })).toContain("missing features");
  });

  it("shows release, device, feedback links, periods and timed successes together", () => {
    const breakdown = { writes: 20, failedWrites: 5, people: 3, issues: 5, lastSeen };
    const report: ReliabilityReport = {
      current: { ...empty, ...breakdown, server: 5, affectedPeople: 3, slowWrites: 3, timedWrites: 15 },
      previous: { ...empty, writes: 10, failedWrites: 2 },
      issues: [issue], devices: [{ ...breakdown, device: "phone" }], releases: [{ ...breakdown, release: issue.lastRelease }],
      slowActions: [{ target: "POST /api/goals", people: 2, slow: 3, timed: 15, p90Ms: 2543 }],
    };
    const html = renderToStaticMarkup(<Reliability report={report} />);
    for (const value of ["25%", "Previously 2 of 10 (20%)", "Phone", issue.lastRelease, "2,543 ms", "/admin/interface-feedback", "/admin/help-feedback"]) {
      expect(html).toContain(value);
    }
  });
});
