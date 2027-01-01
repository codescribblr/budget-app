"use client";
import Link from "next/link";
import { cents, money, ordinaryEnvelopes } from "@/lib/new-look";
import { accountsBehind } from "@/lib/home-status";
import { getCreditCardBalanceOwed } from "@/lib/credit-card-balance";
import type { HelpNumbers } from "@/lib/help/types";
import { AccountUpdateTime, useAccountClock } from "../account-update-time";
import { useBudget, type BudgetData } from "../budget-context";
import { SkeletonRows } from "../skeleton-sections";
import { useActivity } from "./attention";

const titles: Record<HelpNumbers, string> = {
  available: "Your numbers right now",
  balances: "Your accounts right now",
  overspent: "Your envelopes right now",
  review: "Your imports right now",
};

/** The reader's own numbers, where they explain the answer better than an example would. */
export function HelpNumbersPanel({ kind }: { kind: HelpNumbers }) {
  const { data, error } = useBudget();
  if (error && !data) return null;
  const Body = { available: Available, balances: Balances, overspent: Overspent, review: Review }[kind];
  return (
    <section className="nl-help-numbers" aria-labelledby="help-numbers">
      <h2 id="help-numbers">{titles[kind]}</h2>
      {data ? <Body data={data} /> : <SkeletonRows count={kind === "review" ? 1 : 3} label="Loading your numbers" />}
    </section>
  );
}

function Available({ data: { summary } }: { data: BudgetData }) {
  const pending = summary.total_pending_checks;
  return (
    <dl className="nl-help-sum">
      <div><dt>In your accounts</dt><dd>{money(summary.total_monies)}</dd></div>
      <div><dt>Set aside in envelopes</dt><dd>− {money(summary.total_envelopes)}</dd></div>
      <div><dt>Owed on credit cards</dt><dd>− {money(summary.total_credit_card_balances)}</dd></div>
      {cents(pending) !== 0 && <div><dt>Pending checks & deposits</dt><dd>{pending < 0 ? "−" : "+"} {money(Math.abs(pending))}</dd></div>}
      <div><dt>Available to save</dt><dd className={summary.current_savings < 0 ? "nl-negative" : undefined}>{money(summary.current_savings)}</dd></div>
    </dl>
  );
}

function Balances({ data }: { data: BudgetData }) {
  const now = useAccountClock(), activity = useActivity();
  const behind = new Set(activity.data ? accountsBehind(data.accounts, data.cards, activity.data).map(({ key }) => key) : []);
  const rows = [
    ...data.accounts.map((account) => ({ key: `account-${account.id}`, name: account.name, updatedAt: account.updated_at, amount: money(account.balance), href: `/new/accounts/${account.id}`, included: account.include_in_totals })),
    ...data.cards.map((card) => ({ key: `card-${card.id}`, name: card.name, updatedAt: card.updated_at, amount: `${money(getCreditCardBalanceOwed(card))} owed`, href: `/new/credit-cards/${card.id}`, included: card.include_in_totals })),
  ].filter(({ included }) => included).sort((a, b) => Number(behind.has(b.key)) - Number(behind.has(a.key)) || a.updatedAt.localeCompare(b.updatedAt));
  if (!rows.length) return <p>There aren’t any accounts in this budget yet. <Link href="/new/accounts/manage?action=account">Add one</Link></p>;
  return (
    <>
      <p>{behind.size ? "The ones marked below haven’t caught up with transactions you’ve recorded since." : "Compare these with your bank’s site. The oldest is first."}</p>
      <ul className="nl-help-rows">
        {rows.slice(0, 6).map(({ key, name, updatedAt, amount, href }) => (
          <li key={key}>
            <span><Link href={href}>{name}</Link>{behind.has(key) && <em>Looks behind</em>}<AccountUpdateTime updatedAt={updatedAt} now={now} /></span>
            <strong>{amount}</strong>
          </li>
        ))}
      </ul>
      {rows.length > 6 && <Link href="/new/accounts">See all {rows.length} accounts</Link>}
    </>
  );
}

function Overspent({ data }: { data: BudgetData }) {
  const over = ordinaryEnvelopes(data.categories).filter((category) => cents(category.current_balance) < 0).sort((a, b) => a.current_balance - b.current_balance);
  const total = over.reduce((sum, category) => sum + cents(category.current_balance), 0) / 100;
  if (!over.length) return <p>No envelopes are below zero. Nothing to fix right now.</p>;
  return (
    <>
      <p>{money(-total)} would bring {over.length === 1 ? "it" : "them all"} back to zero. You have {money(data.summary.current_savings)} available to save.</p>
      <ul className="nl-help-rows">
        {over.slice(0, 6).map(({ id, name, current_balance }) => (
          <li key={id}><span><Link href={`/new/budget/${id}`}>{name}</Link></span><strong className="nl-negative">{money(current_balance)}</strong></li>
        ))}
      </ul>
      {over.length > 6 && <Link href="/new/budget?filter=negative">See all {over.length}</Link>}
    </>
  );
}

function Review() {
  const activity = useActivity();
  if (activity.error && !activity.data) return <p>We couldn’t check your imports. <button type="button" className="nl-text-button" onClick={activity.retry}>Try again</button></p>;
  if (!activity.data) return <SkeletonRows count={1} label="Checking your imports" />;
  const { waiting, latestPurchase } = activity.data;
  const latest = latestPurchase && new Date(`${latestPurchase}T12:00:00`).toLocaleDateString("en-US", { month: "long", day: "numeric" });
  return (
    <p>
      {waiting ? <><Link href="/new/imports">{waiting} {waiting === 1 ? "transaction is" : "transactions are"} waiting for review</Link>, so your envelopes don’t include {waiting === 1 ? "it" : "them"} yet.</> : "Nothing is waiting for review."}
      {latest && ` Your latest recorded purchase is from ${latest}.`}
    </p>
  );
}
