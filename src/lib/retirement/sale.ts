import type { Holding, PropertyUse } from "./facts";
import type { LifeEvent, RetirementPlan } from "./plan";
import { DEPRECIATION_TAX, HOME_GAIN_UNTAXED, RENTAL_YEARS } from "./rules";

/** What selling something comes to. */
export interface Sale {
  assetId: number;
  name: string;
  price: number;
  fees: number;
  loan: number;
  tax: number;
  /** What's theirs after all that. Negative when they'd have to pay to get out of it. */
  kept: number;
}
export interface SaleTerms {
  use: PropertyUse | null;
  /** Null when there's nothing to go on, and then no tax is counted. */
  paid: number | null;
  /** Nobody said what they paid, so it's our guess. */
  guessed: boolean;
  bought: number;
}

/** With nothing else to go on, property was bought this long ago, for this share of what it's worth now or whatever was borrowed on it. */
const GUESS = { years: 10, share: 0.5 };
/** About how much of a rental's price is the building. The rest is land, which isn't written off. */
const BUILDING = 0.8;

export function saleTerms(holding: Holding, event: Pick<LifeEvent, "paid" | "bought" | "use"> | undefined, year: number): SaleTerms {
  const guess = holding.use ? Math.min(holding.value, Math.max(holding.value * GUESS.share, holding.borrowed)) : null;
  return { use: holding.use && (event?.use ?? holding.use), paid: event?.paid ?? guess, guessed: event?.paid === undefined && guess !== null, bought: event?.bought ?? year - GUESS.years };
}

/** Federal tax on the gain. What a rental wrote off is taxed on its own, and most of the gain on a home isn't taxed at all. */
function taxOn(price: number, fees: number, { use, paid, bought }: SaleTerms, year: number, { gainsTax, people }: RetirementPlan) {
  if (paid === null) return 0;
  const writtenOff = use === "rental" ? paid * BUILDING * Math.min(1, Math.max(0, year - bought) / RENTAL_YEARS) : 0;
  const gain = Math.max(0, price - fees - paid + writtenOff), onWriteOffs = Math.min(gain, writtenOff);
  const rest = Math.max(0, gain - onWriteOffs - (use === "home" ? HOME_GAIN_UNTAXED * people : 0));
  return (onWriteOffs * DEPRECIATION_TAX + rest * gainsTax) / 100;
}

/** `price` and `loan` are in the dollars of the year it's sold, and so is the answer. */
export function sell(holding: Holding, terms: SaleTerms, price: number, loan: number, year: number, plan: RetirementPlan): Sale {
  const fees = terms.use ? (price * plan.sellingCosts) / 100 : 0, tax = taxOn(price, fees, terms, year, plan);
  return { assetId: holding.id, name: holding.name, price, fees, loan, tax, kept: price - fees - loan - tax };
}
