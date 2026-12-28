import { knownPlace } from "@/lib/setup/statement";
import type { Kind, MerchantFact, Price, Purchase, Rhythm } from "./types";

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
/** Sold by the month or by the year. The price says which when there's only one charge. */
const either = (id: string, name: string, match: RegExp, yearlyFrom: number, kind?: Kind): MerchantFact => ({
  ...always(id, name, match, kind), longer: { from: yearlyFrom, rhythm: "yearly" },
});
/** Car insurance is paid by the month or six months at once. */
const insurer = (id: string, name: string, match: RegExp): MerchantFact => ({
  ...always(id, name, match, "bill"), longer: { from: 40_000, rhythm: "twice-a-year" },
});
const never = (id: string, name: string, match: RegExp): MerchantFact => ({
  id, name, match, bills: "never",
});

export const merchantFacts: MerchantFact[] = [
  // Memberships at places that are otherwise shops.
  always("costco-membership", "Costco membership", /COSTCO.*(MEMBER|ANNUAL|RENEWAL)/i, "subscription", "fixed", "yearly"),
  always("sams-membership", "Sam's Club membership", /SAM'?S CLUB.*(MEMBER|RENEWAL)/i, "subscription", "fixed", "yearly"),
  either("amazon-prime", "Amazon Prime", /(AMAZON|AMZN)[\s.*]*PRIME/i, 6_000),
  either("walmart-plus", "Walmart+", /WALMART\s?(\+|PLUS)/i, 6_000),

  // Streaming, news, software and gyms.
  always("netflix", "Netflix", /NETFLIX/i),
  always("spotify", "Spotify", /SPOTIFY/i),
  either("hulu", "Hulu", /\bHULU\b/i, 7_500),
  either("disney-plus", "Disney+", /DISNEY\s?(\+|PLUS)/i, 7_500),
  either("max", "Max", /\b(HBO|HELP\.?MAX\.COM|MAX\.COM)\b/i, 7_500),
  either("peacock", "Peacock", /PEACOCK/i, 6_000),
  either("paramount-plus", "Paramount+", /PARAMOUNT\s?(\+|PLUS)/i, 5_000),
  either("youtube-premium", "YouTube Premium", /YOUTUBE\s?(PREMIUM|TV|MUSIC)/i, 10_000),
  always("icloud", "iCloud storage", /ICLOUD/i),
  always("audible", "Audible", /AUDIBLE/i),
  either("dropbox", "Dropbox", /DROPBOX/i, 9_000),
  always("chatgpt", "ChatGPT", /CHATGPT/i),
  either("claude", "Claude", /CLAUDE\.AI|ANTHROPIC.*(CLAUDE|SUBSCR)/i, 15_000),
  always("midjourney", "Midjourney", /MIDJOURNEY/i),
  always("elevenlabs", "ElevenLabs", /ELEVENLABS/i),
  always("adobe", "Adobe", /\bADOBE\b/i),
  either("canva", "Canva", /\bCANVA\b/i, 9_000),
  either("cursor", "Cursor", /\bCURSOR(,? AI|\.COM)/i, 15_000),
  either("google-one", "Google One", /GOOGLE\s?\*?\s?(GOOGLE )?ONE\b/i, 4_000),
  { ...always("google-workspace", "Google Workspace", /GOOGLE\s?\*?\s?(GSUITE|WORKSPACE)/i), price: undefined },
  either("lastpass", "LastPass", /LASTPASS/i, 2_000),
  either("1password", "1Password", /1PASSWORD/i, 2_500),
  either("nordvpn", "NordVPN", /\bNORD(VPN|PRODUCT)/i, 3_000),
  either("nytimes", "New York Times", /NY\s?TIMES|NEW YORK TIMES/i, 5_000),
  always("planet-fitness", "Planet Fitness", /PLANET\s?FIT/i),
  { ...always("digitalocean", "DigitalOcean", /DIGITAL ?OCEAN/i), price: undefined },

  // Phone, internet, power and insurance.
  always("t-mobile", "T-Mobile", /T-?MOBILE/i, "bill"),
  always("verizon", "Verizon", /VERIZON|\bVZW/i, "bill"),
  always("att", "AT&T", /\bAT\s?&\s?T\b/i, "bill"),
  either("mint-mobile", "Mint Mobile", /MINT MOBILE/i, 17_000, "bill"),
  always("xfinity", "Xfinity", /XFINITY|COMCAST/i, "bill"),
  always("spectrum", "Spectrum", /\bSPECTRUM\b(?! (NAILS|HEALTH|BRANDS|PAINT|PHARM))/i, "bill"),
  always("duke-energy", "Duke Energy", /DUKE\s?ENERGY/i, "bill", "varies"),
  always("georgia-power", "Georgia Power", /GEORGIA POWER/i, "bill", "varies"),
  always("pge", "PG&E", /\bPG\s?&\s?E\b|PGANDE/i, "bill", "varies"),
  always("con-edison", "Con Edison", /\bCON ?ED(ISON)?\b/i, "bill", "varies"),
  always("fpl", "Florida Power & Light", /\bFPL\b|FLORIDA POWER/i, "bill", "varies"),
  insurer("progressive", "Progressive", /PROGRESSIVE (INS|CASUALTY|\*)/i),
  insurer("geico", "GEICO", /\bGEICO\b/i),
  insurer("allstate", "Allstate", /ALLSTATE/i),
  insurer("state-farm", "State Farm", /STATE FARM/i),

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
const billWords =
  /\b(ELECTRIC|ENERGY|POWER (CO|COMPANY|&|AND|BILL)|WATER|SEWER|GAS (CO|COMPANY|UTILITY)|UTILIT(Y|IES)|TRASH|GARBAGE|SANITATION|DISPOSAL|WASTE|PEST|LAWN|INSURANCE|INS PREM|MORTGAGE|LOAN|LN \d+|APARTMENTS?|RENT|HOA|INTERNET|BROADBAND|WIRELESS|BILL ?PAY|AUTO ?PAY)\b/i;
export const subscriptionWords = /\b(SUBSCRIPTION|SUBSCR|MEMBERSHIP|MEMBER FEE|ANNUAL FEE|RENEWAL|AUTO-?RENEW)/i;

/** Said outright. A renewal or an annual fee could still be a license or a one-time thing. */
export const namesItself = /\b(SUBSCRIPTION|SUBSCR|MEMBERSHIP|MEMBER FEE)/i;

/** People pay these on purpose and by the month, but also whenever they like. */
const notProof = new Set(["giving", "loan"]);
const subscriptions = new Set(["streaming", "gym", "memberships"]);

/** Does this read like a bill, a subscription, or a shop? The bank's text has town names in it, so the merchant's name goes first. */
export function readsLike({ merchant, description }: Pick<Purchase, "merchant" | "description">): Kind | "shop" | null {
  const text = `${merchant} ${description}`;
  const place = knownPlace(merchant) ?? knownPlace(description);
  if (place?.list === "bills" && !notProof.has(place.key)) return subscriptions.has(place.key) ? "subscription" : "bill";
  if (subscriptionWords.test(text)) return "subscription";
  if (billWords.test(text)) return "bill";
  return place?.list === "spending" && !payeeOf(description) ? "shop" : null;
}

/**
 * Money sent to a person. Those names are private, so they are never sent to
 * the AI, and the text can't say what the payment was for anyway.
 */
export const personalPayment = /\b(ZELLE|VENMO|CASH ?APP|PAYPAL\s+(INST XFER|TRANSFER)|CHECK #? ?\d+)\b/i;

/** Who a PayPal payment went to, when the bank's text says. */
export function payeeOf(text: string) {
  const found = /PAYPAL\s+INST XFER\s+\d{6}\s+(\S+)|PAYPAL\s?\*\s?(\S+)/i.exec(text);
  return (found?.[1] ?? found?.[2])?.toLowerCase() ?? null;
}

export const factFor = (text: string, facts = merchantFacts) =>
  facts.find((fact) => fact.match.test(text)) ?? null;
