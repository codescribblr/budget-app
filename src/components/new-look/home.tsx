"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { money } from "@/lib/new-look";
import type { Account, CreditCard } from "@/lib/types";
import type { DashboardActivity } from "@/lib/dashboard-activity";
import type { Upcoming } from "@/lib/home-envelopes";
import { getCreditCardBalanceOwed } from "@/lib/credit-card-balance";
import { useFeatures } from "@/contexts/FeatureContext";
import { AccountTypeIcon } from "./account-type-icon";
import { AvailableBuffer } from "./available-buffer";
import { AccountUpdateTime, useAccountClock } from "./account-update-time";
import { HomeNetWorth } from "./home-net-worth";
import { HomeEnvelopes } from "./home-envelopes";
import { HomeGoals } from "./home-goals";
import { HomeInsights } from "./home-insights";
import { HomeOwned } from "./home-owned";
import { useBudget, DataBoundary } from "./budget-context";
import { AvailableCalculation } from "./common";
import {
  HomeHeading,
  HomeSkeleton,
  HomeSkeletonContent,
  HomeRowsSkeleton,
} from "./home-skeleton";
import { HomeStatus } from "./home-status";
import { FirstMonth } from "./first-month";
import { useBudgetResource } from "./use-budget-resource";

export function GuidedHome() {
  const query = useSearchParams();
  const features = useFeatures();
  const premium = !features.error && features.hasPremium;
  const showNetWorth = premium && features.isFeatureEnabled("retirement_planning");
  const showGoals = premium && features.isFeatureEnabled("goals");
  if (
    process.env.NODE_ENV === "development" &&
    query.get("preview") === "loading"
  ) {
    return (
      <>
        <Link href="/new">Show loaded dashboard →</Link>
        <HomeSkeleton showNetWorth={showNetWorth} showGoals={showGoals} />
      </>
    );
  }
  return (
    <>
      <HomeHeading />
      <DataBoundary
        fallback={<HomeSkeletonContent showNetWorth={showNetWorth} showGoals={showGoals} />}
      >
        <HomeContent />
      </DataBoundary>
    </>
  );
}

function HomeContent() {
  const { data, today } = useBudget();
  const features = useFeatures();
  const premium = !features.loading && !features.error && features.hasPremium;
  const scope = `accountId=${data?.identity.activeAccountId}&today=${today}`;
  const activity = useBudgetResource<DashboardActivity>(
    `/api/new/dashboard-activity?${scope}`,
    ["transactions", "imports", "balances"],
  );
  const hasCharges = premium && features.isFeatureEnabled("recurring_transactions");
  // The search for charges can take a few seconds after an import, so the envelopes don't wait for it.
  const charges = useBudgetResource<Upcoming>(hasCharges ? `/api/new/coming-up?${scope}` : null, ["transactions"]);
  if (!data) return null;
  const { summary, categories } = data;
  const available = summary.current_savings;
  const buffer =
    premium && features.isFeatureEnabled("income_buffer")
      ? categories.find((category) => category.is_buffer)
      : undefined;
  const waiting = activity.data?.waiting ?? 0;
  return (
    <>
      <FirstMonth />
      <div className="nl-home-layout">
        <HomeStatus
          activity={activity.data}
          error={activity.error}
          buffer={buffer?.current_balance ?? 0}
          retry={activity.retry}
        />
        <div className="nl-home-column">
          <section className="nl-panel nl-home-available" data-tour="available">
            <h2>Available to save</h2>
            <div className={`nl-big-number ${available < 0 ? "nl-negative" : ""}`}>
              {money(available)}
            </div>
            {waiting > 0 && (
              <p className="nl-home-waiting">
                This doesn’t include {waiting} {waiting === 1 ? "transaction" : "transactions"} waiting for review.
              </p>
            )}
            <dl className="nl-home-totals">
              <div>
                <dt>In your accounts</dt>
                <dd>{money(summary.total_monies)}</dd>
              </div>
              <div>
                <dt>Owed on cards</dt>
                <dd>{money(summary.total_credit_card_balances)}</dd>
              </div>
              <div>
                <dt>In envelopes</dt>
                <dd>{money(summary.total_envelopes)}</dd>
              </div>
            </dl>
            <AvailableCalculation />
            {buffer && (
              <details className="nl-home-buffer">
                <summary>
                  Income buffer <strong>{money(buffer.current_balance)}</strong>
                </summary>
                <AvailableBuffer key={data.identity.activeAccountId} />
              </details>
            )}
          </section>
          <HomeEnvelopes activity={activity.data} error={activity.error} retry={activity.retry} charges={charges.data?.coming ?? null} />
          <HomeInsights
            activity={activity.data}
            error={activity.error}
            retry={activity.retry}
            charges={charges.data}
            loading={features.loading || (hasCharges && !charges.data && !charges.error)}
          />
        </div>
        <div className="nl-home-column">
          <HomeNetWorth />
          <HomeGoals />
          <HomeAccounts
            accounts={data.accounts}
            cards={data.cards}
            counts={activity.data?.accountCounts}
            loading={!activity.data && !activity.error}
          />
          <HomeOwned />
        </div>
      </div>
    </>
  );
}

function HomeAccounts({
  accounts,
  cards,
  counts = {},
  loading,
}: {
  accounts: Account[];
  cards: CreditCard[];
  counts?: DashboardActivity["accountCounts"];
  loading: boolean;
}) {
  const now = useAccountClock();
  const rows = [...accounts, ...cards]
    .filter((account) => account.include_in_totals)
    .map((account) => {
      const card = "available_credit" in account;
      const key = `${card ? "card" : "account"}-${account.id}`;
      return {
        key,
        name: account.name,
        updatedAt: account.updated_at,
        count: counts[key] ?? 0,
        href: `/new/${card ? "credit-cards" : "accounts"}/${account.id}`,
        icon: card ? ("card" as const) : (account.account_type ?? "checking"),
        type: card ? "Credit card" : (account.account_type ?? "checking"),
        balance: card
          ? money(account.available_credit)
          : money(account.balance),
        owed: card ? getCreditCardBalanceOwed(account) : null,
      };
    })
    .sort(
      (a, b) =>
        b.count - a.count ||
        b.updatedAt.localeCompare(a.updatedAt) ||
        a.name.localeCompare(b.name) ||
        a.key.localeCompare(b.key),
    );
  // One left over isn't worth folding away.
  const main = rows.length > 7 ? rows.slice(0, 6) : rows;
  const rest = rows.slice(main.length);
  const list = (items: typeof rows) => (
    <ul className="nl-home-rows">
      {items.map(({ key, href, icon, type, name, balance, owed, updatedAt }) => (
        <li key={key}>
          <Link href={href}>
            <span className="flex items-start gap-2">
              <span className="mt-0.5 shrink-0 nl-accent"><AccountTypeIcon type={icon} size={17} /></span>
              <span>
                <span className="nl-home-account-name">{name}</span>
                <span className="sr-only"> ({type})</span>
                <AccountUpdateTime updatedAt={updatedAt} now={now} />
              </span>
            </span>
            <span className="nl-home-card-balance">
              <strong>{balance}</strong>
              {owed !== null && <small>available</small>}
              {owed !== null && <small>{money(owed)} owed</small>}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
  return (
    <section
      className="nl-panel nl-home-accounts"
      aria-labelledby="home-accounts-title"
    >
      <div className="nl-section-title">
        <h2 id="home-accounts-title">Account balances</h2>
        <Link href="/new/accounts">All accounts →</Link>
      </div>
      {rows.length === 0 ? (
        <p>No accounts are included in this total.</p>
      ) : loading && rest.length > 0 ? (
        // Which six to show isn't known yet, and swapping them a moment later would be jarring.
        <HomeRowsSkeleton label="Loading the accounts you use most" rows={main.length} accounts />
      ) : (
        <>
          {list(main)}
          {rest.length > 0 && (
            <details className="nl-home-quiet">
              <summary>
                {rest.length} more accounts
              </summary>
              {list(rest)}
            </details>
          )}
        </>
      )}
    </section>
  );
}
