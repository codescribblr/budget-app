import { describe, expect, it } from "vitest";
import { envelopeFilter, envelopeReviewHref, envelopeReviewTarget, envelopeDetailHref, type EnvelopeTab } from "../envelope-navigation";

describe("envelope review navigation", () => {
  it.each<EnvelopeTab>(["activity", "transfer", "adjust"])("links directly to %s while preserving the filter", tab => {
    const href = envelopeReviewHref(42, tab, "filter=negative");
    const params = new URL(href, "https://example.test").searchParams;
    expect(envelopeReviewTarget(params)).toEqual({ categoryId: 42, tab });
    expect(params.get("filter")).toBe("negative");
  });

  it.each<EnvelopeTab>(["activity", "transfer", "adjust"])("keeps the %s popup on the dashboard, including after close", tab => {
    const href = envelopeReviewHref(42, tab, "tour=show", "/new");
    const url = new URL(href, "https://example.test");
    expect(url.pathname).toBe("/new");
    expect(envelopeReviewTarget(url.searchParams)).toEqual({ categoryId: 42, tab });
    expect(envelopeReviewHref(null, tab, url.search, "/new")).toBe("/new?tour=show");
  });

  it("defaults new, old, and unknown-tab review links to set balance", () => {
    expect(envelopeReviewHref(42)).toBe("/new/budget?envelope=42&tab=adjust");
    expect(envelopeReviewTarget(new URLSearchParams("envelope=42"))).toEqual({ categoryId: 42, tab: "adjust" });
    expect(envelopeReviewTarget(new URLSearchParams("envelope=42&tab=unknown"))).toEqual({ categoryId: 42, tab: "adjust" });
  });

  it("clears only dialog state on close, so refresh does not reopen it", () => {
    expect(envelopeReviewHref(null, "activity", "filter=negative&envelope=42&tab=transfer")).toBe("/new/budget?filter=negative");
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
  it("remembers the filter for the way back and drops popup-specific state", () => {
    expect(envelopeDetailHref(42, "filter=negative&envelope=42&tab=transfer")).toBe("/new/budget/42?filter=negative");
    expect(envelopeDetailHref(42, "filter=invalid&checkin=daily")).toBe("/new/budget/42");
    expect(["negative", "surplus", "invalid", ""].map((filter) => envelopeFilter(new URLSearchParams({ filter })))).toEqual(["negative", "surplus", "all", "all"]);
  });
});
