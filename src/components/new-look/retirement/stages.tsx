import { TriangleAlert } from "lucide-react";
import type { Stage } from "@/lib/retirement/insights";
import { about, stageTitle, typicalMonth } from "@/lib/retirement/words";

/** A month at each point where the money comes from somewhere new. */
export function Stages({ found, age }: { found: Stage[]; age: number }) {
  if (!found.length) return null;
  return (
    <section className="nl-retire-stages" aria-labelledby="retire-stages-title">
      <h2 id="retire-stages-title">Where the money {found[0].point.age === age ? "comes" : "would come"} from</h2>
      <p className="nl-muted">A typical month, in today’s dollars.</p>
      <div>
        {found.map((stage) => {
          const month = typicalMonth(stage);
          const sources = [
            { label: "Social Security", amount: month.socialSecurity }, { label: "Pension and other income", amount: month.otherIncome }, { label: "Your savings", amount: month.savings },
          ].filter(({ amount }) => amount >= 1);
          const most = Math.max(month.total, ...sources.map(({ amount }) => amount), 1);
          const costs = [["living costs", month.living], ["loan payments", month.loans], ["taxes", month.tax]] as const;
          return (
            <section className="nl-panel" key={stage.point.age}>
              <h3>{stageTitle(stage, age)}</h3>
              <p className="nl-retire-month">{about(month.total)} <small>a month</small></p>
              <dl>
                {sources.map(({ label, amount }) => (
                  <div key={label}><dt>{label}</dt><dd>{about(amount)}</dd><i aria-hidden="true"><b style={{ width: `${(amount / most) * 100}%` }} /></i></div>
                ))}
              </dl>
              {month.unmet >= 1 && <p className="nl-retire-short"><TriangleAlert size={15} aria-hidden="true" /> {about(month.unmet)} a month not covered</p>}
              {month.extra >= 1 && <p className="nl-setup-help">{about(month.extra)} more than you’d need, which stays saved.</p>}
              <p className="nl-setup-help">For {new Intl.ListFormat("en-US").format(costs.filter(([, amount]) => amount >= 1).map(([label, amount]) => `${about(amount)} ${label}`))}.</p>
            </section>
          );
        })}
      </div>
    </section>
  );
}
