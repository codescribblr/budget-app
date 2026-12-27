import type { Kind, MerchantFact, Price, Rhythm } from "./types";

/**
 * PLUG IN HERE: merchants we are certain about. The first match wins, so one
 * thing a merchant sells ("Costco membership") goes above the merchant itself.
 *
 *   always     One charge is enough. This merchant only bills on a schedule.
 *   sometimes  It bills on a schedule and also sells other things.
 *   never      A shop. Going every week doesn't make it a bill.
 *
 * Only add what is true for every customer. A maybe belongs to the AI step.
 */
const always = (
  id: string,
  name: string,
  match: RegExp,
  kind: Kind = "subscription",
  price: Price = "fixed",
  rhythm: Rhythm = "monthly",
): MerchantFact => ({ id, name, match, kind, price, rhythm, bills: "always" });
const sometimes = (id: string, name: string, match: RegExp, kind?: Kind): MerchantFact => ({
  id, name, match, kind, bills: "sometimes",
});
const never = (id: string, name: string, match: RegExp): MerchantFact => ({
  id, name, match, bills: "never",
});

export const merchantFacts: MerchantFact[] = [
  // Memberships at places that are otherwise shops.
  always("costco-membership", "Costco membership", /COSTCO.*(MEMBER|ANNUAL|RENEWAL)/i, "subscription", "fixed", "yearly"),
  always("sams-membership", "Sam's Club membership", /SAM'?S CLUB.*(MEMBER|RENEWAL)/i, "subscription", "fixed", "yearly"),
  // No usual rhythm for Prime: it bills monthly or yearly, so the history or price decides.
  { ...always("amazon-prime", "Amazon Prime", /(AMAZON|AMZN)[\s.*]*PRIME/i), rhythm: undefined },
  always("walmart-plus", "Walmart+", /WALMART\s?(\+|PLUS)/i),

  // Streaming, news, software and gyms.
  always("netflix", "Netflix", /NETFLIX/i),
  always("spotify", "Spotify", /SPOTIFY/i),
  always("hulu", "Hulu", /\bHULU\b/i),
  always("disney-plus", "Disney+", /DISNEY\s?(\+|PLUS)/i),
  always("max", "Max", /\b(HBO|HELP\.?MAX\.COM|MAX\.COM)\b/i),
  always("peacock", "Peacock", /PEACOCK/i),
  always("paramount-plus", "Paramount+", /PARAMOUNT\s?(\+|PLUS)/i),
  always("youtube-premium", "YouTube Premium", /YOUTUBE\s?(PREMIUM|TV|MUSIC)/i),
  always("icloud", "iCloud storage", /ICLOUD/i),
  always("dropbox", "Dropbox", /DROPBOX/i),
  always("chatgpt", "ChatGPT", /CHATGPT/i),
  always("nytimes", "New York Times", /NY\s?TIMES|NEW YORK TIMES/i),
  always("planet-fitness", "Planet Fitness", /PLANET\s?FIT/i),

  // Phone, internet and insurance.
  always("t-mobile", "T-Mobile", /T-?MOBILE/i, "bill"),
  always("verizon", "Verizon", /VERIZON|\bVZW/i, "bill"),
  always("att", "AT&T", /\bAT\s?&\s?T\b/i, "bill"),
  always("xfinity", "Xfinity", /XFINITY|COMCAST/i, "bill"),
  always("spectrum", "Spectrum", /SPECTRUM (MOBILE|INTERNET|CABLE)|SPECTRUM\b.*\bAUTOPAY/i, "bill"),
  { ...always("progressive", "Progressive", /PROGRESSIVE (INS|CASUALTY|\*)/i, "bill"), rhythm: undefined },
  { ...always("geico", "GEICO", /\bGEICO\b/i, "bill"), rhythm: undefined },

  // They bill on a schedule and also sell one-off things.
  sometimes("apple", "Apple", /APPLE\.COM\/BILL/i, "subscription"),
  sometimes("google", "Google", /GOOGLE\s?\*/i, "subscription"),
  sometimes("microsoft", "Microsoft", /MICROSOFT/i, "subscription"),
  sometimes("patreon", "Patreon", /PATREON/i, "subscription"),

  // Shops, food and gas.
  never("costco", "Costco", /COSTCO/i),
  never("amazon", "Amazon", /AMAZON|AMZN/i),
  never("walmart", "Walmart", /WAL-?MART/i),
  never("target", "Target", /\bTARGET\b/i),
  never("groceries", "Groceries", /\b(KROGER|PUBLIX|ALDI|SAFEWAY|TRADER JOE'?S|WHOLE FOODS)\b/i),
  never("coffee-and-fast-food", "Coffee and fast food", /\b(STARBUCKS|DUNKIN|MCDONALD'?S|CHIPOTLE|SUBWAY|PANERA|CHICK-FIL-A|TACO BELL)\b/i),
  never("gas", "Gas stations", /\b(SHELL OIL|EXXON|CHEVRON|SPEEDWAY|SHEETZ|WAWA)\b/i),
];

/** Words that mean a bill when the charge also repeats. Not proof by themselves. */
export const billWords =
  /\b(ELECTRIC|POWER|ENERGY|WATER|SEWER|GAS (CO|COMPANY|UTILITY)|UTILIT(Y|IES)|TRASH|WASTE|INSURANCE|MORTGAGE|APARTMENTS?|RENT|HOA|INTERNET|BROADBAND|WIRELESS)\b/i;
export const subscriptionWords = /\b(SUBSCRIPTION|SUBSCR|MEMBERSHIP|MEMBER FEE|RENEWAL|AUTO-?RENEW)\b/i;

/**
 * Money sent to a person. Those names are private, so they are never sent to
 * the AI, and the text can't say what the payment was for anyway.
 */
export const personalPayment = /\b(ZELLE|VENMO|CASH ?APP|PAYPAL (INST XFER|TRANSFER)|CHECK \d+)\b/i;

export const factFor = (text: string, facts = merchantFacts) =>
  facts.find((fact) => fact.match.test(text)) ?? null;
