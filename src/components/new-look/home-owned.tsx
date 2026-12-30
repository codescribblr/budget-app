"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { ChevronDown } from "lucide-react";
import { useFeatures } from "@/contexts/FeatureContext";
import { ownedGroups, type OwnedGroup, type OwnedItem, type OwnedKey } from "@/lib/home-owned";
import { money } from "@/lib/new-look";
import type { Loan, NonCashAsset } from "@/lib/types";
import { AccountTypeIcon, type AccountIconType } from "./account-type-icon";
import { AccountUpdateTime, useAccountClock } from "./account-update-time";
import { useBudget } from "./budget-context";
import { HomeOwnedSkeleton } from "./home-skeleton";
import { useBudgetResource } from "./use-budget-resource";

const icons: Record<OwnedKey, AccountIconType> = { property: "real_estate", investments: "investment", other: "vehicle", loans: "loan" };

/** What this browser remembers: whether there was anything to show, and which sections were left open. */
interface Seen { empty: boolean; open: OwnedKey[] | null }
const seenKey = (budgetId?: number) => `nl-home-owned:${budgetId}`;
function readSeen(key: string): Seen {
  try {
    const seen = JSON.parse(localStorage.getItem(key) ?? "null");
    return { empty: seen?.empty === true, open: Array.isArray(seen?.open) ? seen.open : null };
  } catch { return { empty: false, open: null }; }
}
function writeSeen(key: string, seen: Seen) {
  try { localStorage.setItem(key, JSON.stringify(seen)); } catch { /* It opens the usual way next time. */ }
}

/** Property, investments, vehicles and loans, folded by kind. */
export function HomeOwned() {
  const { data } = useBudget();
  const features = useFeatures();
  const ready = !features.loading && !features.error;
  const showAssets = ready && features.isFeatureEnabled("non_cash_assets");
  const showLoans = ready && features.hasPremium && features.isFeatureEnabled("loans");
  if (!data || (!showAssets && !showLoans)) return null;
  return <Owned key={data.identity.activeAccountId} budgetId={data.identity.activeAccountId} showAssets={showAssets} showLoans={showLoans} />;
}

function Owned({ budgetId, showAssets, showLoans }: { budgetId: number; showAssets: boolean; showLoans: boolean }) {
  const key = seenKey(budgetId);
  const now = useAccountClock();
  const [seen, setSeen] = useState(() => readSeen(key));
  const assets = useBudgetResource<NonCashAsset[]>(showAssets ? "/api/non-cash-assets" : null, ["planning", "balances"]);
  const loans = useBudgetResource<Loan[]>(showLoans ? "/api/loans" : null, ["planning", "balances"]);
  // Totals are after loans, so half of the records would give a wrong number.
  const loaded = (!showAssets || !!assets.data) && (!showLoans || !!loans.data);
  const failed = !loaded && ((showAssets && assets.error) || (showLoans && loans.error));
  const groups = loaded ? ownedGroups(assets.data ?? [], loans.data ?? []) : [];
  const empty = loaded && !groups.length;
  useEffect(() => {
    if (!loaded) return;
    const last = readSeen(key);
    if (last.empty !== empty) writeSeen(key, { ...last, empty });
  }, [loaded, empty, key]);
  // Someone with nothing here last time doesn't need to watch an empty card load.
  if (empty || (!loaded && !failed && seen.empty)) return null;

  const open = seen.open ?? groups.slice(0, 1).map((group) => group.key);
  function toggle(group: OwnedKey, on: boolean) {
    if (open.includes(group) === on) return;
    const next = { empty: false, open: on ? [...open, group] : open.filter((other) => other !== group) };
    setSeen(next);
    writeSeen(key, next);
  }
  return (
    <section className="nl-panel nl-home-owned" aria-labelledby="home-owned-title">
      <div className="nl-section-title">
        <h2 id="home-owned-title">Everything else</h2>
        <Link href={showAssets ? "/new/investments" : "/new/loans"}>{showAssets ? "All assets" : "All loans"} →</Link>
      </div>
      {failed ? (
        <div className="nl-home-read-error" role="alert">
          Your assets and loans couldn’t load.{" "}
          <button type="button" className="nl-text-button" onClick={() => { if (assets.error) assets.retry(); if (loans.error) loans.retry(); }}>Try again</button>
        </div>
      ) : !loaded ? (
        <HomeOwnedSkeleton />
      ) : (
        groups.map((group) => (
          <Group key={group.key} group={group} now={now} open={open.includes(group.key)} toggle={(on) => toggle(group.key, on)} />
        ))
      )}
    </section>
  );
}

function Group({ group, now, open, toggle }: { group: OwnedGroup; now: number; open: boolean; toggle: (open: boolean) => void }) {
  return (
    <details className="nl-home-owned-group" open={open} onToggle={(event) => toggle(event.currentTarget.open)}>
      <summary>
        <span className="nl-holding-emblem"><AccountTypeIcon type={icons[group.key]} size={18} /></span>
        <span className="nl-home-owned-title">
          {group.title}
          <small>{group.count}</small>
        </span>
        <span className="nl-home-owned-total">
          <strong className={group.total < 0 ? "nl-negative" : undefined}>{money(group.total)}</strong>
          {(group.afterLoans || group.key === "loans") && <small>{group.key === "loans" ? "still owed" : "after loans"}</small>}
        </span>
        <ChevronDown size={16} aria-hidden="true" />
      </summary>
      <ul>
        {group.items.map((item) => <Item key={item.key} item={item} now={now} />)}
      </ul>
    </details>
  );
}

function Item({ item, now }: { item: OwnedItem; now: number }) {
  const { debt } = item;
  return (
    <li>
      <Link href={item.href} className="nl-home-owned-item">
        <AccountTypeIcon type={item.type} size={17} />
        <span>
          <span className="nl-home-account-name">{item.name}</span>
          <AccountUpdateTime updatedAt={item.updatedAt} now={now} />
        </span>
        <strong>{money(item.amount)}</strong>
      </Link>
      {debt && (
        <div className="nl-home-owned-debt">
          <div className="nl-home-owned-bar" aria-hidden="true"><i style={{ width: `${debt.percent}%` }} /></div>
          <span>{debt.yours > 0 ? <><strong>{money(debt.yours)}</strong> yours</> : "Worth less than what’s owed"}</span>
          <Link href={debt.href} title={debt.names}><span className="sr-only">{debt.names}: </span>{money(debt.owed)} owed</Link>
        </div>
      )}
    </li>
  );
}
