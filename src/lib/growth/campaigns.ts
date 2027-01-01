// A public URL is arbitrary input. Keep only these labels, never someone's search,
// a referring URL, a user identifier or the text of an unknown campaign.
export const CAMPAIGN_SOURCES = [
  "google", "bing", "duckduckgo", "youtube", "reddit", "facebook", "instagram", "meta",
  "tiktok", "linkedin", "x", "threads", "bluesky", "pinterest", "newsletter", "podcast",
  "partner", "community", "referral", "jarback", "email", "print",
] as const;
export const CAMPAIGN_MEDIA = [
  "cpc", "ppc", "paid", "paid-social", "social", "organic", "email", "newsletter",
  "referral", "display", "video", "affiliate", "sponsorship", "link", "qr",
] as const;
export const CAMPAIGN_NAMES = [
  "campaign", "launch", "new-year", "spring", "summer", "fall", "winter", "newsletter",
  "budgeting", "envelopes", "free", "premium", "trial", "comparison", "sharing", "referral",
] as const;
export const CAMPAIGN_PAGES = [
  "/", "/features", "/envelope-budgeting", "/jarback-vs-everydollar", "/jarback-vs-goodbudget",
  "/jarback-vs-rocket-money", "/jarback-vs-ynab", "/signup",
] as const;

export function isCampaignName(value: string): boolean {
  const slug = value.replace(/-[0-9]{1,4}$/, "");
  return CAMPAIGN_NAMES.some(name => slug === name);
}

export function campaignTags(params: URLSearchParams) {
  const tag = (key: string, valid: (code: string) => boolean) => {
    const raw = params.get("utm_" + key);
    if (!raw) return "untagged";
    const code = raw.toLowerCase().replaceAll("_", "-");
    return valid(code) ? code : "other";
  };
  return {
    source: tag("source", value => CAMPAIGN_SOURCES.some(code => value === code)),
    medium: tag("medium", value => CAMPAIGN_MEDIA.some(code => value === code)),
    campaign: tag("campaign", isCampaignName),
  };
}

export const VISIT_COOKIE = "jarback-visit";
export const VISIT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
