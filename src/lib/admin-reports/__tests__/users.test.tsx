import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AdminUsersList } from "@/components/admin/AdminUsersList";
import { AdminUserDetailView } from "@/components/admin/AdminUserDetailView";
import { personalPlan, type AdminUserListItem } from "../users";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams("admins=exclude&filter=subscribed&page=2&search=private"),
}));

const free: AdminUserListItem = {
  id: "reader", email: null, createdAt: "2026-01-01T00:00Z", verified: false, lastSignInAt: null, isAdmin: false,
  wizardCompleted: false, isPremium: false, isTrialing: false, subscribed: false, delinquent: false,
  cancelAtPeriodEnd: false, subscriptionStatus: null, trialEnd: null, subscriptionEnd: null,
};

describe("admin users", () => {
  it("distinguishes paid, granted, ending, trial and overdue plans", () => {
    expect(personalPlan(free)).toBe("Free");
    expect(personalPlan({ ...free, isPremium: true })).toBe("Premium grant");
    expect(personalPlan({ ...free, subscribed: true })).toBe("Premium");
    expect(personalPlan({ ...free, subscribed: true, cancelAtPeriodEnd: true })).toBe("Premium ending");
    expect(personalPlan({ ...free, isTrialing: true })).toBe("Premium trial");
    expect(personalPlan({ ...free, delinquent: true, subscriptionStatus: "unpaid" })).toBe("Unpaid");
  });

  it("starts with the linked filters and shows a table placeholder while loading", () => {
    const html = renderToStaticMarkup(<AdminUsersList />);
    expect(html).toContain('value="subscribed" selected=""');
    expect(html).toContain('value="exclude" selected=""');
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain("Last sign-in");
    expect(html).not.toContain("Last activity");
    expect(html).not.toContain("No users match");
  });

  it("preserves safe filters when returning from a detail page", () => {
    const html = renderToStaticMarkup(<AdminUserDetailView userId="reader" />);
    expect(html).toContain("/admin/users?page=2&amp;filter=subscribed&amp;admins=exclude");
    expect(html).not.toContain("private");
  });
});
