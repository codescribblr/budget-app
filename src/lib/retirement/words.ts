import type { RetirementFacts } from "./facts";
import { MARKET_SWING, type Lever, type Outlook, type Stage, type Standing } from "./insights";
import type { LifeEvent, RetirementPlan, SocialSecurityLevel } from "./plan";
import { currentAge } from "./project";
import { REDUCED_SOCIAL_SECURITY } from "./rules";

const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
/** An estimate isn't good to the cent. */
export const about = (amount: number) => dollars.format(Math.round(amount) || 0);
/** For bigger sums, rounded so they don't look more certain than they are. */
export const roughly = (amount: number) => about(Math.abs(amount) >= 10_000 ? Math.round(amount / 1_000) * 1_000 : Math.round(amount / 100) * 100);
const years = (count: number) => `${count} ${count === 1 ? "year" : "years"}`;

export const standingWords: Record<Standing, string> = { "on-track": "On track", tight: "Tight", short: "Falls short" };

/** "Around 63 to 67". Null once they've retired. */
export function ageRange({ earliest }: Outlook, now: number): { title: string; detail: string } | null {
  if (!earliest) return null;
  const { expected, cautious } = earliest;
  const slow = `even if investments grow ${MARKET_SWING} points a year slower`;
  if (expected === null) return { title: "Not by 80, as things stand", detail: "On these numbers the money doesn’t last at any age up to 80. The changes below show what would help most." };
  const first = expected === now ? "now" : `${expected}`;
  if (cautious === null) return { title: expected === now ? "Maybe now" : `${expected} at the earliest`, detail: `Your money would last from ${first} if investments grow as expected. If they grow ${MARKET_SWING} points a year slower, it wouldn’t last at any age up to 80.` };
  if (cautious === expected) return { title: expected === now ? "You could stop now" : `Around ${expected}`, detail: `Your money would last from ${first}, ${slow}.` };
  return {
    title: expected === now ? `Between now and ${cautious}` : `Around ${expected} to ${cautious}`,
    detail: `Your money would last from ${first} if investments grow as expected, and from ${cautious} ${slow}.`,
  };
}

/** What happens at the age they picked. */
export function standingDetail({ expected, cautious, standing }: Outlook, plan: RetirementPlan): string {
  const end = expected.points.at(-1)!.age;
  if (standing === "short") return `Your money would run out when you’re about ${expected.runsOut}, and you’re planning through ${end}.`;
  if (standing === "tight") return `Your money lasts through ${end} if investments grow as expected, but runs out around ${cautious.runsOut} if they grow ${MARKET_SWING} points a year slower.`;
  return `Your money lasts through ${end}, even if investments grow ${MARKET_SWING} points a year slower. You’d have about ${roughly(expected.margin)} left if they grow as expected.${plan.events.some(({ type }) => type === "liquidation") ? " That includes what you plan to sell." : ""}`;
}

export function leverTitle({ id, amount, name }: Lever, retired = false): { title: string; detail?: string } {
  switch (id) {
    case "save": return { title: `Save ${about(amount)} more a month` };
    case "leftover": return { title: `Save the ${about(amount)} your budget leaves over`, detail: "Each month, until you retire." };
    case "spend": return { title: `Spend ${about(amount)} less a month${retired ? "" : " in retirement"}` };
    case "later": return { title: `Work ${years(amount)} longer` };
    case "claim": return { title: `Wait until ${amount} to start Social Security` };
    case "sell": return { title: `Sell ${name} ${retired ? "now" : "when you retire"}`, detail: `Worth ${roughly(amount)} today, before paying off any loan on it. If it’s your home, you’d need another one.` };
    case "loan": return { title: `Save your ${name ? `${name} payment` : "loan payments"} once ${name ? "it’s" : "they’re"} paid off`, detail: `${about(amount)} a month, until you retire.` };
    case "benefit-cut": return { title: `Social Security pays ${amount}% from ${REDUCED_SOCIAL_SECURITY.from}`, detail: "What it could pay if Congress changes nothing." };
    case "prices": return { title: "Prices rise 1 point faster every year" };
    case "longer": return { title: `You live ${years(amount)} longer than planned` };
  }
}
/** What the change does, in the plainest terms that fit. `good` is for the person, not the number. */
export function effectWords({ effect }: Lever, plan: RetirementPlan): { text: string; good: boolean } {
  if (effect.kind === "retire") return effect.years > 0 ? { text: `Retire ${years(effect.years)} sooner`, good: true } : { text: `Retire ${years(-effect.years)} later`, good: false };
  if (effect.kind === "lasts") {
    if (effect.years > 0) return { text: effect.always ? `Lasts through ${plan.throughAge}` : `Lasts ${years(effect.years)} longer`, good: true };
    return { text: `Runs out ${years(-effect.years)} ${effect.always ? "short" : "sooner"}`, good: false };
  }
  return effect.amount > 0 ? { text: `${roughly(effect.amount)} more at the end`, good: true } : { text: `${roughly(-effect.amount)} less at the end`, good: false };
}

export function stageTitle({ point: { age }, why }: Stage, now: number): string {
  if (why === "retired" && age === now) return `Now, at ${age}`;
  return { retired: `At ${age}, when you retire`, "social-security": `At ${age}, with Social Security`, loans: `At ${age}, with your loans paid off`, later: `At ${age}, later on` }[why];
}
/** A month of a stage. What comes in adds up to what goes out, without that year's one-time costs. */
export function typicalMonth({ point }: Stage) {
  const month = (amount: number) => amount / 12;
  const out = point.living + point.loans + point.tax, rest = Math.max(0, out - point.socialSecurity - point.otherIncome);
  const unmet = Math.min(rest, point.unmet);
  return {
    total: month(out), living: month(point.living), loans: month(point.loans), tax: month(point.tax), socialSecurity: month(point.socialSecurity), otherIncome: month(point.otherIncome),
    savings: month(rest - unmet), unmet: month(unmet), extra: month(Math.max(0, point.socialSecurity + point.otherIncome - out)),
  };
}

export const eventNames: Record<LifeEvent["type"], string> = {
  liquidation: "Sell something I own", windfall: "Receive money, like an inheritance", one_time_expense: "Pay for something big", expense_change: "Spend a different amount from then on",
};
export const socialSecurityWords: Record<SocialSecurityLevel, string> = {
  full: "All of it", reduced: `${REDUCED_SOCIAL_SECURITY.share}% from ${REDUCED_SOCIAL_SECURITY.from}`, half: "Half of it", none: "None of it",
};
export function eventWords(event: LifeEvent, facts: RetirementFacts): { title: string; amount: string; past: boolean } {
  const asset = facts.holdings.find(({ id }) => id === event.assetId);
  const age = event.year - facts.birthYear, past = age < currentAge(facts);
  const fallback = { liquidation: asset ? `Sell ${asset.name}` : "Sell something that’s no longer in your budget", windfall: "Money coming in", one_time_expense: "A big expense", expense_change: "A change in spending" }[event.type];
  const amount = {
    liquidation: asset ? `Worth ${roughly(asset.value)} today` : "Doesn’t count", windfall: `+${about(event.amount ?? 0)}`, one_time_expense: `−${about(event.amount ?? 0)}`, expense_change: `${about(event.amount ?? 0)} a year`,
  }[event.type];
  return { title: event.description?.trim() || fallback, amount, past };
}

/** What's being tried, for the save bar. */
export function changeWords(before: RetirementPlan, after: RetirementPlan): string[] {
  const said: string[] = [];
  const changed = <Key extends keyof RetirementPlan>(key: Key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]);
  const monthly = (amount: number | null, label: string) => amount === null ? `${label} from your budget` : `${label} ${about(amount)} a month`;
  if (changed("retirementAge")) said.push(`retire at ${after.retirementAge}`);
  if (changed("spending")) said.push(monthly(after.spending, "spend"));
  if (changed("saving")) said.push(monthly(after.saving, "save"));
  if (changed("socialSecurityAge")) said.push(`Social Security at ${after.socialSecurityAge}`);
  if (changed("savePaidOffLoans")) said.push(after.savePaidOffLoans ? "save paid-off loan payments" : "don’t save paid-off loan payments");
  if (changed("events")) said.push("what happens along the way");
  if (changed("excluded")) said.push("what counts");
  if ((["throughAge", "socialSecurity", "socialSecurityAmount", "otherIncome", "growth", "cashGrowth", "inflation", "raises", "tax", "leftoverSaved"] as const).some(changed)) said.push("your assumptions");
  return said;
}
