import type { ReactNode } from "react";
import { money } from "@/lib/new-look";

type Impact = { id: number; name: string; amount: number }[];
/** "Groceries: $20.00 less left · Fun: $20.00 more left" */
export const effectText = (impact: Impact) =>
  impact
    .map(
      (item) =>
        `${item.name}: ${money(Math.abs(item.amount))} ${item.amount > 0 ? "more" : "less"} left`,
    )
    .join(" · ");

/** What a change does to the money in envelopes, before somebody saves it. */
export function BudgetEffect({
  impact,
  children,
}: {
  impact: Impact;
  children?: ReactNode;
}) {
  const change =
    Math.round(impact.reduce((sum, item) => sum + item.amount, 0) * 100) / 100;
  return (
    <section
      className="nl-correction-impact"
      aria-label="Effect on your budget"
    >
      <h3>Effect on your budget</h3>
      {impact.length ? (
        <dl>
          {impact.map((item) => (
            <div key={item.id}>
              <dt>{item.name}</dt>
              <dd>
                {money(Math.abs(item.amount))}{" "}
                {item.amount > 0 ? "more" : "less"} left
              </dd>
            </div>
          ))}
          <div>
            <dt>Available to save</dt>
            <dd>
              {change === 0
                ? "No net change"
                : `${money(Math.abs(change))} ${change > 0 ? "less" : "more"}`}
            </dd>
          </div>
        </dl>
      ) : (
        <p>Envelope balances and available to save stay the same.</p>
      )}
      {children}
    </section>
  );
}
