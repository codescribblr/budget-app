"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  ArrowRight,
  CalendarDays,
  Wallet,
  Banknote,
  PiggyBank,
  CreditCard as CardIcon,
} from "lucide-react";
import { cents, money } from "@/lib/new-look";
import type { Account, CreditCard } from "@/lib/types";
import type { DashboardActivity } from "@/lib/dashboard-activity";
import { monthlyFundingSuggestion } from "@/lib/payday-funding";
import { getCreditCardBalanceOwed } from "@/lib/credit-card-balance";
import { useFeatures } from "@/contexts/FeatureContext";
import { AvailableBuffer } from "./available-buffer";
import { AccountUpdateTime, useAccountClock } from "./account-update-time";
import { HomeNetWorth } from "./home-net-worth";
import { HomeEnvelopes } from "./home-envelopes";
import { useBudget, DataBoundary } from "./budget-context";
import { AvailableCalculation } from "./common";
import {
  HomeHeading,
  HomeSkeleton,
  HomeSkeletonContent,
} from "./home-skeleton";
import { CheckinRoutines } from "./checkin-routines";
import { FirstMonth } from "./first-month";
import { useBudgetResource } from "./use-budget-resource";

export function GuidedHome() {
  const query = useSearchParams();
  const features = useFeatures();
  const showNetWorth =
    !features.error &&
    features.hasPremium &&
    features.isFeatureEnabled("retirement_planning");
  if (
    process.env.NODE_ENV === "development" &&
    query.get("preview") === "loading"
  ) {
    return (
      <>
        <Link href="/new">Show loaded dashboard →</Link>
        <HomeSkeleton showNetWorth={showNetWorth} />
      </>
    );
  }
  return (
    <>
      <HomeHeading />
      <DataBoundary
        fallback={<HomeSkeletonContent showNetWorth={showNetWorth} />}
      >
        <HomeContent requested={query.get("checkin")} />
      </DataBoundary>
    </>
  );
}

function HomeContent({ requested }: { requested: string | null }) {
  const { data, today, canEdit } = useBudget();
  const features = useFeatures();
  const activity = useBudgetResource<DashboardActivity>(
    `/api/new/dashboard-activity?accountId=${data?.identity.activeAccountId}&today=${today}`,
    ["transactions"],
  );
  if (!data) return null;
  const { summary, categories } = data;
  const available = summary.current_savings;
  const buffer =
    !features.loading &&
    !features.error &&
    features.hasPremium &&
    features.isFeatureEnabled("income_buffer")
      ? categories.find((category) => category.is_buffer)
      : undefined;
  const earlyMonth =
    Number(today.slice(-2)) <= 5 &&
    data.funding.month === today.slice(0, 7) + "-01";
  const monthly =
    earlyMonth && canEdit
      ? monthlyFundingSuggestion(
          categories,
          data.funding.categories,
          available,
          buffer?.current_balance ?? 0,
        )
      : null;
  const fundMonth = available >= 0 && monthly && monthly.amount > 0;
  const paycheck =
    canEdit && cents(available) > 0 && activity.data?.paycheckDate;
  return (
    <>
    <FirstMonth />
    <div className="nl-home-layout">
      <section className="nl-panel nl-home-available" data-tour="available">
        <h2>Available to save</h2>
        <div className={`nl-big-number ${available < 0 ? "nl-negative" : ""}`}>
          {money(available)}
        </div>
        <AvailableCalculation />
        {buffer && (
          <details className="nl-home-buffer">
            <summary>
              Income buffer <strong>{money(buffer.current_balance)}</strong>
            </summary>
            <AvailableBuffer key={data.identity.activeAccountId} />
          </details>
        )}
        {(paycheck || fundMonth) && (
          <div className="nl-home-fund">
            <p>
              {paycheck &&
                `Likely paycheck received ${new Date(paycheck + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" })}. `}
              {fundMonth &&
                `${money(monthly.remaining)} left to fund this month.`}
            </p>
            <Link href="/new/payday">
              {paycheck
                ? "Allocate this paycheck"
                : "Fund this month’s envelopes"}{" "}
              <ArrowRight size={15} aria-hidden="true" />
            </Link>
          </div>
        )}
      </section>
      <CheckinRoutines requested={requested} />
      <HomeEnvelopes
        categories={categories}
        activity={activity.data}
        error={activity.error}
        retry={activity.retry}
      />
      <HomeAccounts
        accounts={data.accounts}
        cards={data.cards}
        counts={activity.data?.accountCounts}
      />
      <div className="nl-home-plan">
        <section className="nl-panel">
          <h2 className="nl-icon-heading">
            <CalendarDays className="nl-accent" size={21} aria-hidden="true" />
            Your monthly plan
          </h2>
          <dl className="nl-metrics">
            <div>
              <dt>Planned monthly funding</dt>
              <dd>{money(summary.total_monthly_budget)}</dd>
            </div>
            <div>
              <dt>Monthly net income</dt>
              <dd>{money(summary.monthly_net_income)}</dd>
            </div>
          </dl>
          <Link href="/new/plan">Review the plan →</Link>
        </section>
        <HomeNetWorth />
      </div>
    </div>
    </>
  );
}

function HomeAccounts({
  accounts,
  cards,
  counts = {},
}: {
  accounts: Account[];
  cards: CreditCard[];
  counts?: DashboardActivity["accountCounts"];
}) {
  const icons = { checking: Wallet, savings: PiggyBank, cash: Banknote };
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
        Icon: card ? CardIcon : (icons[account.account_type] ?? Wallet),
        type: card ? "Credit card" : (account.account_type ?? "checking"),
        balance: card
          ? `${money(account.available_credit)} available`
          : money(account.balance),
        owed: card ? getCreditCardBalanceOwed(account) : null,
      };
    })
    .sort(
      (a, b) =>
        b.count - a.count ||
        a.name.localeCompare(b.name) ||
        a.key.localeCompare(b.key),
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
      ) : (
        <ul className="nl-home-rows">
          {rows.map(({ key, href, Icon, type, name, balance, owed, updatedAt }) => (
            <li key={key}>
              <Link href={href}>
                <span className="flex items-start gap-2">
                  <Icon
                    size={17}
                    className="mt-0.5 shrink-0 nl-accent"
                    aria-hidden="true"
                  />
                  <span>
                    <span className="nl-home-account-name">{name}</span>
                    <span className="sr-only"> ({type})</span>
                    <AccountUpdateTime updatedAt={updatedAt} now={now} />
                  </span>
                </span>
                <span className="nl-home-card-balance">
                  <strong>{balance}</strong>
                  {owed !== null && <small>{money(owed)} owed</small>}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
