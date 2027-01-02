import type { RetirementFacts } from "@/lib/retirement/facts";
import type { Month } from "@/lib/retirement/insights";
import type { RetirementPlan } from "@/lib/retirement/plan";
import type { Owned, Sources } from "@/lib/retirement/project";

/** One kind of money keeps one color everywhere on the page, whether it's something they own or something that pays a bill. */
export interface Series<Key extends string> { key: Key; label: string; color: string }

/** In the order the bars stack. What keeps coming is at the bottom, so it's easy to see what the rest has to cover. */
export function sourceSeries({ lasting }: RetirementFacts, { otherIncome }: RetirementPlan): Series<keyof Sources>[] {
  const steady = lasting.filter(({ socialSecurity }) => !socialSecurity), rent = steady.some(({ assetId }) => assetId !== null), other = otherIncome > 0 || steady.some(({ assetId }) => assetId === null);
  return [
    { key: "steady", label: rent && !other ? "Rent" : rent ? "Rent and other income" : "Pension and other income", color: "var(--retire-property)" },
    { key: "pay", label: "Your pay", color: "var(--retire-pay)" },
    { key: "socialSecurity", label: "Social Security", color: "var(--retire-benefit)" },
    { key: "spendable", label: "Cash and investments", color: "var(--retire-spendable)" },
    { key: "retirement", label: "Retirement accounts", color: "var(--retire-accounts)" },
    { key: "unmet", label: "Not covered", color: "var(--nl-negative)" },
  ];
}
export const ownedSeries: (Series<Exclude<keyof Owned, "debts" | "netWorth">> & { hint: string })[] = [
  { key: "spendable", label: "Cash and investments", color: "var(--retire-spendable)", hint: "You can spend this any time." },
  { key: "retirement", label: "Retirement accounts", color: "var(--retire-accounts)", hint: "Taxed when it comes out, with a 10% penalty before 59½." },
  { key: "property", label: "Property and belongings", color: "var(--retire-property)", hint: "After any loans. Only cash once you sell it." },
  { key: "leftOut", label: "Left out", color: "var(--chart-other)", hint: "Yours, but not counted on for living costs." },
];
export const costRows: { key: Exclude<keyof Month["costs"], "total">; label: string }[] = [
  { key: "living", label: "Living costs" }, { key: "property", label: "Property costs" }, { key: "loans", label: "Loan payments" }, { key: "health", label: "Health insurance" }, { key: "tax", label: "Taxes" },
];

/** The color beside a name. What isn't covered is striped too, so it never depends on color alone. */
export const Swatch = ({ of: { key, color } }: { of: Series<string> }) => <i className="nl-retire-swatch" data-unmet={key === "unmet" || undefined} style={{ "--swatch": color } as React.CSSProperties} aria-hidden="true" />;
