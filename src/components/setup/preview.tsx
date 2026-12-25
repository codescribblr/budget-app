"use client";
import { money } from "@/lib/new-look";
import { moneyOnHand } from "@/lib/setup/funding";
import type { SetupAnswers, SetupPlan } from "@/lib/setup/types";
import styles from "./setup.module.css";

const whole = (value: number) => Number.isInteger(value) ? `${value < 0 ? "−" : ""}$${Math.abs(value).toLocaleString("en-US")}` : money(value);

/** The budget taking shape beside the questions, so each answer visibly turns into something. */
export function BudgetPreview({ answers, plan }: { answers: SetupAnswers; plan: SetupPlan }) {
  const known = answers.accounts.some((row) => row.balance.trim());
  // Automatic savings appear once the plan itself is on screen; before that they would only jump around.
  const rows = plan.envelopes.filter((row) => row.group !== "savings" || row.opening > 0 || row.origin === "you").map((row) => ({ ...row, monthly: row.minimum ?? row.monthly }));
  const planned = rows.reduce((total, row) => total + row.monthly, 0);
  return (
    <aside className={styles.preview} aria-label="Your budget so far">
      <h2>Your budget so far</h2>
      <dl>
        <div><dt>Money you have today</dt><dd data-empty={!known || undefined}>{known ? whole(moneyOnHand(answers)) : "Not yet"}</dd></div>
        <div><dt>Coming in each month</dt><dd data-empty={!plan.income || undefined}>{plan.income ? whole(plan.income) : "Not yet"}</dd></div>
        <div><dt>In envelopes each month</dt><dd data-empty={!planned || undefined}>{planned ? whole(Math.round(planned * 100) / 100) : "Not yet"}</dd></div>
      </dl>
      {plan.income > 0 && <div className={styles.meter} data-over={plan.left < 0 || undefined} aria-hidden><i style={{ width: `${Math.min(100, planned / plan.income * 100)}%` }} /></div>}
      {rows.length ? (
        <ul className={styles.stack}>
          {rows.slice(0, 9).map((row) => (
            <li key={row.key} data-group={row.group}><span>{row.name}</span><b>{whole(row.monthly || row.opening)}</b></li>
          ))}
          {rows.length > 9 && <li className={styles.more}>and {rows.length - 9} more</li>}
        </ul>
      ) : <p className={styles.previewEmpty}>Your envelopes will show up here as you answer.</p>}
    </aside>
  );
}
