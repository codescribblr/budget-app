import { cents } from "./new-look";
import type { Loan, NonCashAsset } from "./types";

/** What the home page's "Everything else" card shows: assets by kind, each with what's still owed on it. See docs/HOME.md. */

export type OwnedKey = "property" | "investments" | "other" | "loans";

export interface OwnedItem {
  key: string;
  name: string;
  href: string;
  type: NonCashAsset["asset_type"] | "loan";
  updatedAt: string;
  /** What it's worth. For a loan on its own, what's still owed. */
  amount: number;
  /** Null when nothing is owed on it. */
  debt: { owed: number; yours: number; percent: number; href: string; names: string } | null;
}

export interface OwnedGroup {
  key: OwnedKey;
  title: string;
  count: string;
  /** What's left after the loans on these assets. For loans, what's still owed. */
  total: number;
  afterLoans: boolean;
  items: OwnedItem[];
}

const kinds: Record<NonCashAsset["asset_type"], Exclude<OwnedKey, "loans">> = {
  real_estate: "property",
  investment: "investments",
  cryptocurrency: "investments",
  vehicle: "other",
  art: "other",
  insurance: "other",
  collectibles: "other",
  other: "other",
};
const groups: { key: OwnedKey; title: string; one: string; many: string }[] = [
  { key: "property", title: "Property", one: "property", many: "properties" },
  { key: "investments", title: "Investments", one: "account", many: "accounts" },
  { key: "other", title: "Vehicles & other", one: "item", many: "items" },
  { key: "loans", title: "Other loans", one: "loan", many: "loans" },
];
const sum = (amounts: number[]) => amounts.reduce((total, amount) => total + cents(amount), 0) / 100;

export function ownedGroups(assets: NonCashAsset[], loans: Loan[]): OwnedGroup[] {
  const known = new Set(assets.map(({ id }) => id));
  // A loan that's paid off has nothing left to show here.
  const owing = loans.filter(({ balance }) => cents(Number(balance)) > 0);
  const items: (OwnedItem & { group: OwnedKey })[] = assets.map((asset) => {
    const against = owing.filter((loan) => loan.linked_non_cash_asset_id === asset.id);
    const amount = Number(asset.current_value);
    const owed = sum(against.map(({ balance }) => Number(balance)));
    const yours = sum([amount, -owed]);
    return {
      group: kinds[asset.asset_type] ?? "other",
      key: `asset-${asset.id}`,
      name: asset.name,
      href: `/new/investments/${asset.id}`,
      type: asset.asset_type,
      updatedAt: asset.updated_at,
      amount,
      debt: against.length
        ? {
            owed,
            yours,
            percent: amount > 0 ? Math.max(0, Math.min(100, (yours / amount) * 100)) : 0,
            href: against.length === 1 ? `/new/loans/${against[0].id}` : "/new/loans",
            names: against.map(({ name }) => name).join(", "),
          }
        : null,
    };
  });
  for (const loan of owing)
    if (loan.linked_non_cash_asset_id == null || !known.has(loan.linked_non_cash_asset_id))
      items.push({
        group: "loans",
        key: `loan-${loan.id}`,
        name: loan.name,
        href: `/new/loans/${loan.id}`,
        type: "loan",
        updatedAt: loan.updated_at,
        amount: Number(loan.balance),
        debt: null,
      });
  return groups.flatMap(({ key, title, one, many }) => {
    const mine = items
      .filter(({ group }) => group === key)
      .sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
    if (!mine.length) return [];
    return {
      key,
      title,
      count: `${mine.length} ${mine.length === 1 ? one : many}`,
      total: sum(mine.map(({ amount, debt }) => debt?.yours ?? amount)),
      afterLoans: mine.some(({ debt }) => debt),
      items: mine.map(({ group: _group, ...item }) => item),
    };
  });
}
