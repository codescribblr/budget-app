import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { recordVisit } from "./campaign-visit";
import { campaignTags, VISIT_ID } from "@/lib/growth/campaigns";

const send = vi.fn();
const location = { pathname: "/", protocol: "https:", search: "" };
beforeEach(() => {
  send.mockReset().mockResolvedValue(new Response());
  location.pathname = "/";
  location.search = "";
  vi.stubGlobal("window", { location });
  vi.stubGlobal("document", { cookie: "" });
  vi.stubGlobal("fetch", send);
});
afterEach(() => vi.unstubAllGlobals());

describe("campaign visit in the browser", () => {
  it("keeps the first source for signup and discards referral, email, invitation and search data", () => {
    location.search = "?utm_source=Google&utm_medium=paid_social&utm_campaign=new_year_2027&utm_term=private";
    recordVisit();
    expect(document.cookie).toContain("Max-Age=1800; SameSite=Lax; Secure");
    expect(document.cookie.split(";")[0].split("=")[1]).toMatch(VISIT_ID);
    location.pathname = "/features";
    recordVisit();
    location.pathname = "/signup";
    location.search = "?email=person@example.test&redirectTo=/invite/secret&utm_source=reddit";
    recordVisit();
    recordVisit(true);
    const first = { landing: "/", source: "google", medium: "paid-social", campaign: "new-year-2027" };
    expect(send.mock.calls.map(([, init]) => JSON.parse(init.body))).toEqual([
      { event: "visit", ...first }, { event: "signup", ...first }, { event: "confirmed" },
    ]);
    expect(send.mock.calls[0][1].referrerPolicy).toBe("origin");
  });

  it("groups unknown tags without keeping the text and separates missing tags", () => {
    expect(campaignTags(new URLSearchParams("utm_source=private&utm_campaign=person@example.test")))
      .toEqual({ source: "other", medium: "untagged", campaign: "other" });
  });

  it("ignores private and login pages and doesn't affect signup if cookies or requests fail", () => {
    for (const pathname of ["/new", "/login", "/invite/secret", "/auth/callback", "/privacy"]) {
      location.pathname = pathname;
      recordVisit();
    }
    expect(send).not.toHaveBeenCalled();
    location.pathname = "/signup";
    send.mockRejectedValue(new Error("offline"));
    expect(() => recordVisit()).not.toThrow();
    vi.stubGlobal("document", { get cookie() { throw new Error("blocked"); } });
    expect(() => recordVisit()).not.toThrow();
    expect(send).toHaveBeenCalledTimes(1);
  });
});
