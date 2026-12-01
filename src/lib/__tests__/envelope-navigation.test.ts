import { describe, expect, it } from "vitest";
import { envelopeReviewHref, envelopeReviewTarget, envelopeDetailHref, type EnvelopeTab } from "../envelope-navigation";

describe("envelope review navigation", () => {
  it.each<EnvelopeTab>(["activity", "transfer", "adjust"])("links directly to %s while preserving check-in context", tab => {
    const href = envelopeReviewHref(42, tab, "checkin=weekly&filter=negative");
    const params = new URL(href, "https://example.test").searchParams;
    expect(envelopeReviewTarget(params)).toEqual({ categoryId: 42, tab });
    expect(params.get("checkin")).toBe("weekly");
    expect(params.get("filter")).toBe("negative");
  });

  it.each<EnvelopeTab>(["activity", "transfer", "adjust"])("keeps the %s popup on the dashboard, including after close", tab => {
    const href = envelopeReviewHref(42, tab, "checkin=weekly", "/new");
    const url = new URL(href, "https://example.test");
    expect(url.pathname).toBe("/new");
    expect(envelopeReviewTarget(url.searchParams)).toEqual({ categoryId: 42, tab });
    expect(envelopeReviewHref(null, tab, url.search, "/new")).toBe("/new?checkin=weekly");
  });

  it("defaults new, old, and unknown-tab review links to set balance", () => {
    expect(envelopeReviewHref(42)).toBe("/new/budget?envelope=42&tab=adjust");
    expect(envelopeReviewTarget(new URLSearchParams("envelope=42"))).toEqual({ categoryId: 42, tab: "adjust" });
    expect(envelopeReviewTarget(new URLSearchParams("envelope=42&tab=unknown"))).toEqual({ categoryId: 42, tab: "adjust" });
  });

  it("clears only dialog state on close, so refresh does not reopen it", () => {
    expect(envelopeReviewHref(null, "activity", "checkin=daily&envelope=42&tab=transfer")).toBe("/new/budget?checkin=daily");
    expect(envelopeReviewHref(null, "activity", "envelope=42&tab=adjust")).toBe("/new/budget");
  });

  it("replaces an existing target and rejects ambiguous category IDs", () => {
    expect(envelopeReviewHref(7, "transfer", "envelope=42&tab=activity")).toBe("/new/budget?envelope=7&tab=transfer");
    for (const id of ["", "0", "-1", "1.5", "1e3", "NaN", "42abc", "9007199254740992"]) {
      expect(envelopeReviewTarget(new URLSearchParams({ envelope: id, tab: "transfer" })).categoryId).toBeNull();
    }
  });
});

describe("envelope detail links", () => {
  it("preserves a valid check-in and drops popup-specific state", () => {
    expect(envelopeDetailHref(42, "checkin=daily&envelope=42&tab=transfer")).toBe("/new/budget/42?checkin=daily");
    expect(envelopeDetailHref(42, "checkin=invalid")).toBe("/new/budget/42");
  });
});
