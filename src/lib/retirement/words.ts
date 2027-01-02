import type { RetirementFacts } from "./facts";
import { MARKET_SWING, type Lever, type Milestone, type Moves, type Outlook, type Standing } from "./insights";
import { inToday, typed, type LifeEvent, type RetirementPlan, type SocialSecurityLevel } from "./plan";
import { currentAge, type Owned, type Projection } from "./project";
import { REDUCED_SOCIAL_SECURITY, requiredWithdrawalAge } from "./rules";
import type { Sale } from "./sale";

const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
/** An estimate isn't good to the cent. */
export const about = (amount: number) => dollars.format(Math.round(amount) || 0);
/** For bigger sums, rounded so they don't look more certain than they are. */
export const roughly = (amount: number) => about(Math.abs(amount) >= 10_000 ? Math.round(amount / 1_000) * 1_000 : Math.round(amount / 100) * 100);
const list = (parts: string[]) => new Intl.ListFormat("en-US").format(parts);
export const names = (items: { name: string }[]) => list(items.map(({ name }) => name));
const years = (count: number) => `${count} ${count === 1 ? "year" : "years"}`;

export const standingWords: Record<Standing, string> = { "on-track": "On track", tight: "Tight", short: "Falls short" };

/** "Around 63 to 67". Null once they've retired. */
export function ageRange({ earliest }: Pick<Outlook, "earliest">, now: number): { title: string; detail: string } | null {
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
  return `Your money lasts through ${end}, even if investments grow ${MARKET_SWING} points a year slower.`;
}

/** What somebody would be living on, in a sentence. Property is set apart, since it isn't cash. */
export function ownedWords({ spendable, retirement, property }: Owned): string {
  const cash = spendable >= 500 ? `${roughly(spendable)} you can spend` : "nothing in cash or investments", accounts = retirement >= 500 ? ` and ${roughly(retirement)} in retirement accounts` : "";
  return `You’d start with ${cash}${accounts}.${property >= 500 ? ` Another ${roughly(property)} would be in property, which only becomes cash when you sell it.` : ""}`;
}

/** "from 47 to 55", for what a change would do to the earliest age. */
export function movesWords(moves: Moves): string | null {
  if (!moves) return null;
  const say = (age: number | null) => (age === null ? "past 80" : `${age}`);
  return moves.from === null ? `from past 80 to ${say(moves.to)}` : `from ${say(moves.from)} to ${say(moves.to)}`;
}

export function leverTitle({ id, amount, name, use }: Lever, retired = false): { title: string; detail?: string } {
  switch (id) {
    case "save": return { title: `Save ${about(amount)} more a month` };
    case "leftover": return { title: `Save the ${about(amount)} your budget leaves over`, detail: "Each month, until you retire." };
    case "spend": return { title: `Spend ${about(amount)} less a month${retired ? "" : " in retirement"}` };
    case "later": return { title: `Work ${years(amount)} longer` };
    case "claim": return { title: `Wait until ${amount} to start Social Security` };
    case "sell": return { title: `Sell ${name} ${retired ? "now" : "when you retire"}`, detail: `You’d keep about ${roughly(amount)} after selling costs, tax and any loan. ${use === "rental" ? "Its rent would stop." : use === "home" ? "This doesn’t count what living somewhere else would cost." : "If it’s your home, this doesn’t count what living somewhere else would cost."}` };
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

export const eventNames: Record<LifeEvent["type"], string> = {
  liquidation: "Sell something I own", windfall: "Get money, like an inheritance", one_time_expense: "Pay for something big", expense_change: "Live on a different amount from then on",
};
export const socialSecurityWords: Record<SocialSecurityLevel, string> = {
  full: "All of it", reduced: `${REDUCED_SOCIAL_SECURITY.share}% from ${REDUCED_SOCIAL_SECURITY.from}`, half: "Half of it", none: "None of it",
};
/** What an event is called, and its money in today's dollars. */
export function eventWords(event: LifeEvent, facts: RetirementFacts, plan: RetirementPlan): { title: string; amount: string | null; past: boolean } {
  const asset = facts.holdings.find(({ id }) => id === event.assetId), past = event.year < facts.year, sum = typed(event) ?? inToday(event, plan, facts.year);
  const fallback = { liquidation: asset ? `Sell ${asset.name}` : "Sell something that’s no longer in your budget", windfall: "Money coming in", one_time_expense: "A big expense", expense_change: "A change in living costs" }[event.type];
  const amount = { liquidation: asset ? null : "Doesn’t count", windfall: `+${roughly(sum)}`, one_time_expense: `−${roughly(sum)}`, expense_change: null }[event.type];
  return { title: event.description?.trim() || fallback, amount, past };
}
/** Where the price goes: "$17,000 in selling costs, $66,000 for the loan and $21,000 in tax". */
export function saleWords({ price, fees, loan, tax, kept }: Sale): string {
  const gone = [fees >= 50 ? `${roughly(fees)} in selling costs` : "", loan >= 50 ? `${roughly(loan)} for the loan` : "", tax >= 50 ? `${roughly(tax)} in tax` : ""].filter(Boolean);
  const sells = `Sells for about ${roughly(price)}.`;
  if (kept < -50) return `${sells} You’d owe ${roughly(-kept)} on top of that, after ${list(gone)}.`;
  return gone.length ? `${sells} You’d keep ${roughly(kept)} after ${list(gone)}.` : sells;
}

/** What happens then, and what it means for them. `tone` picks the marker. */
export function milestoneWords(milestone: Milestone, facts: RetirementFacts, plan: RetirementPlan, { points }: Projection): { title: string; detail?: string; amount?: string | null; tone?: "good" | "bad" | "held" } {
  const point = points[milestone.year - facts.year], before = points[milestone.year - facts.year - 1];
  const month = (amount: number) => `${about(amount / 12)} a month`;
  switch (milestone.id) {
    case "event": {
      const { event, sale } = milestone, { title, amount } = eventWords(event, facts, plan);
      if (event.type === "liquidation") return { title, amount: sale ? `+${roughly(Math.max(0, sale.kept))}` : amount, detail: sale ? saleWords(sale) : undefined };
      if (event.type !== "expense_change") return { title, amount };
      if (point.held?.event === event) return { title, detail: `Not counted yet. It would leave only ${month(point.held.living)} to live on, instead of ${about(point.costs.living / 12)}.`, tone: "held" };
      const from = before?.costs.living, to = point.costs.living;
      return { title, amount: month(to), detail: from === undefined ? "For living costs, on top of loans, property costs and health insurance." : Math.abs(from - to) < 12 ? "It doesn’t change what you’d live on." : `Living costs go from ${about(from / 12)} to ${month(to)}.` };
    }
    case "retire": {
      const { pay: _pay, unmet: _unmet, ...from } = point.from, kept = from.steady + from.socialSecurity, total = point.costs.total - point.costs.oneTime;
      return { title: "You stop working", detail: kept >= total - 12 ? `You’d need about ${month(total)}, and your other income covers it.` : `You’d need about ${month(total)}. ${kept >= 12 ? `Other income covers ${about(kept / 12)} of it, and savings` : "Savings"} cover ${kept >= 12 ? "the rest" : "it"}.` };
    }
    case "spent": return { title: "Your cash and investments are used up", detail: point.from.unmet > 1 || !(points[milestone.year - facts.year + 1]?.from.retirement ?? 0) ? undefined : `Retirement accounts take over${milestone.early ? ", with a 10% penalty until 59½" : ""}.` };
    case "accounts": return { title: "You start using retirement accounts", detail: milestone.early ? "With a 10% penalty until 59½." : milestone.age === requiredWithdrawalAge(facts.birthYear) ? "The law has you take some out every year from here on." : undefined };
    case "penalty-ends": return { title: "The early withdrawal penalty ends", detail: "Money from retirement accounts is only taxed from here on.", tone: "good" };
    case "medicare": return { title: "Medicare starts", detail: `Health insurance comes to about ${month(point.costs.health)}${before?.costs.health ? `, down from ${about(before.costs.health / 12)}` : ""}.`, tone: "good" };
    case "benefit": return { title: "Social Security starts", detail: "In today’s money, before tax.", amount: `+${about(milestone.amount)} a month`, tone: "good" };
    case "loan": {
      // The payment stays the same while prices rise, so by then it's a smaller part of a month than it is now.
      const paid = milestone.amount, feels = paid / (1 + plan.inflation / 100) ** (milestone.year - facts.year);
      return { title: `${milestone.name} is paid off`, detail: paid >= 1 ? `That’s ${about(paid)} a month you no longer pay${feels < paid * 0.9 ? `, about ${about(feels)} in today’s dollars` : ""}.` : undefined, tone: "good" };
    }
    case "runs-out": return { title: "The money runs out", detail: point.own.property >= 500 ? `There’s still ${roughly(point.own.property)} in property, but nothing left to spend unless you sell it.` : "Income no longer covers what you’d spend.", tone: "bad" };
    case "end": return { title: `You’re planning through ${milestone.age}`, detail: point.from.unmet > 1 ? `You’d be about ${month(point.from.unmet)} short by then.` : `You’d have about ${roughly(point.own.spendable + point.own.retirement)} left to live on${point.own.property >= 500 ? `, and ${roughly(point.own.property)} in property` : ""}.` };
  }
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
  if (changed("excluded") || changed("included")) said.push("what counts");
  if ((["throughAge", "socialSecurity", "socialSecurityAmount", "otherIncome", "growth", "growthLimit", "cashGrowth", "inflation", "raises", "tax", "gainsTax", "sellingCosts", "people", "healthInsurance", "leftoverSaved"] as const).some(changed)) said.push("your assumptions");
  return said;
}
