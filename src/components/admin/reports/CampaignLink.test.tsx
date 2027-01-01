import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { APP_URL } from "@/lib/branding";
import { campaignTags, CAMPAIGN_MEDIA, CAMPAIGN_NAMES, CAMPAIGN_PAGES, CAMPAIGN_SOURCES } from "@/lib/growth/campaigns";
import { CampaignLink, campaignUrl, copyCampaignLink } from "./CampaignLink";

const fields = { page: "/features", source: "google", medium: "cpc", campaign: "new-year", number: "2027" };
const url = APP_URL + "/features?utm_source=google&utm_medium=cpc&utm_campaign=new-year-2027";

describe("campaign links", () => {
  it("renders all approved choices, a readable preview and a copy button", () => {
    const html = renderToStaticMarkup(<CampaignLink />);
    for (const code of [...CAMPAIGN_PAGES, ...CAMPAIGN_NAMES, ...CAMPAIGN_MEDIA, ...CAMPAIGN_SOURCES]) {
      expect(html).toContain('value="' + code + '"');
    }
    expect(html.match(/<select/g)).toHaveLength(4);
    expect(html).toContain("Jarback vs. Rocket Money");
    expect(html).toContain('aria-label="Campaign link"');
    expect(html).toContain(APP_URL + "/?utm_source=newsletter&amp;utm_medium=email&amp;utm_campaign=launch");
    expect(html).toContain("Copy link");
    expect(html).toContain('role="status"');
  });

  it("uses the canonical origin and generates only codes recognized by the visit tracker", () => {
    expect(campaignUrl(fields)).toBe(url);
    for (const page of CAMPAIGN_PAGES) {
      for (const number of ["", "1", "007", "2027"]) {
        const result = new URL(campaignUrl({ ...fields, page, number }));
        expect(result.origin).toBe(APP_URL);
        expect(result.pathname).toBe(page);
        expect(campaignTags(result.searchParams)).toEqual({
          source: fields.source, medium: fields.medium, campaign: number ? "new-year-" + number : "new-year",
        });
      }
    }
  });

  it.each([
    { page: "//elsewhere.test" }, { page: "/signup?email=person@example.test" },
    { source: "private" }, { medium: "custom" }, { campaign: "personal-info" },
    { number: "12345" }, { number: "123A" }, { number: "1.5" }, { number: "-7" },
  ])("does not produce a link for unsupported input %o", change => {
    expect(campaignUrl({ ...fields, ...change })).toBe("");
  });
});

describe("copying a campaign link", () => {
  const preview = () => ({ value: url, focus: vi.fn(), select: vi.fn() });
  afterEach(() => vi.unstubAllGlobals());

  it("copies just the generated URL and reports success after permission is granted", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    const field = preview();
    expect(await copyCampaignLink(url, field)).toBe("copied");
    expect(writeText).toHaveBeenCalledExactlyOnceWith(url);
    expect(field.focus).not.toHaveBeenCalled();
  });

  it.each(["denied", "missing"])("selects the link for manual copying if clipboard access is %s", async reason => {
    vi.stubGlobal("navigator", reason === "missing" ? {} : { clipboard: { writeText: vi.fn().mockRejectedValue(new Error()) } });
    const field = preview();
    expect(await copyCampaignLink(url, field)).toBe("manual");
    expect(field.focus).toHaveBeenCalledOnce();
    expect(field.select).toHaveBeenCalledOnce();
  });

  it("does not move focus after the link changed during a delayed clipboard request", async () => {
    let deny!: () => void;
    const pending = new Promise<void>((_, reject) => { deny = () => reject(new Error()); });
    vi.stubGlobal("navigator", { clipboard: { writeText: () => pending } });
    const field = preview();
    const result = copyCampaignLink(url, field);
    field.value = campaignUrl({ ...fields, number: "2" });
    deny();
    await result;
    expect(field.focus).not.toHaveBeenCalled();
    expect(field.select).not.toHaveBeenCalled();
  });
});
