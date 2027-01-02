import type { IncomeStream, Loan, NonCashAsset } from "./types";
import { cents, parseMoney } from "./new-look";
import { checkVin } from "./vin";

export type HoldingKind = "loans" | "investments";
export type Holding = Loan | NonCashAsset;
export const holdingEndpoint = (kind: HoldingKind) =>
  kind === "loans" ? "/api/loans" : "/api/non-cash-assets";
export const holdingValue = (item: Holding) =>
  Number("balance" in item ? item.balance : item.current_value);
export function loanReduction(loan: Loan) {
  const start = Number(loan.starting_balance);
  if (!Number.isFinite(start) || start <= 0) return null;
  const reduction = (cents(start) - cents(Number(loan.balance))) / 100;
  return { start, reduction, percent: (reduction / start) * 100 };
}
export const isPaidOff = (loan: Loan) => cents(Number(loan.balance)) <= 0;
/** What is owed on an asset and what its owner has in it. */
export function assetStanding(asset: NonCashAsset, loans: Loan[]) {
  const linked = loans.filter((l) => l.linked_non_cash_asset_id === asset.id);
  const owed = linked.reduce((sum, l) => sum + cents(Number(l.balance)), 0);
  const value = cents(Number(asset.current_value));
  return {
    loans: linked,
    owed: owed / 100,
    equity: (value - owed) / 100,
    /** Share of the value that is yours, 0 to 100. */
    share:
      value > 0 ? Math.max(0, Math.min(100, ((value - owed) / value) * 100)) : 0,
  };
}
/** What changes elsewhere when a loan drops to $0 or is removed. Both have the same effect. */
export function loanFinishEffects(
  loan: Loan,
  asset: NonCashAsset | undefined,
  loans: Loan[],
) {
  const before = asset && assetStanding(asset, loans);
  const after =
    asset &&
    assetStanding(
      asset,
      loans.filter((l) => l.id !== loan.id),
    );
  return {
    netWorth: loan.include_in_net_worth ? Number(loan.balance) : 0,
    asset:
      asset && before && after
        ? {
            name: asset.name,
            equityBefore: before.equity,
            equityAfter: after.equity,
            stillOwed: after.owed,
          }
        : null,
  };
}
/** The assumed yearly change, and the value it gives one year from now. */
export function yearAhead(asset: NonCashAsset) {
  const rate = Number(asset.estimated_return_percentage) || 0;
  return {
    rate,
    label: `${rate > 0 ? "+" : rate < 0 ? "−" : ""}${Math.abs(rate)}%`,
    value:
      Math.round(cents(Number(asset.current_value)) * (1 + rate / 100)) / 100,
  };
}
/** Income streams tied to an asset, before tax. */
export function assetIncome(asset: NonCashAsset, streams: IncomeStream[]) {
  const linked = streams.filter((s) => s.linked_non_cash_asset_id === asset.id);
  const yearly =
    linked.reduce((sum, s) => sum + cents(Number(s.annual_income)), 0) / 100;
  const value = Number(asset.current_value);
  return {
    streams: linked,
    yearly,
    percentOfValue: value > 0 && yearly > 0 ? (yearly / value) * 100 : null,
  };
}
/** For saved calendar dates such as a maturity date, which have no time zone. */
export const monthYear = (value: string) =>
  new Date(value).toLocaleDateString("en-US", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
export const recordedDate = (value: string) =>
  new Date(value).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
export function paymentDay(day: number | null) {
  if (!day) return "No due day saved";
  const suffix =
    day % 100 >= 11 && day % 100 <= 13
      ? "th"
      : { 1: "st", 2: "nd", 3: "rd" }[day % 10] || "th";
  return `${day}${suffix} of each month`;
}
export interface HoldingDraft {
  name: string;
  amount: string;
  institution: string;
  rate: string;
  payment: string;
  due: string;
  start: string;
  opened: string;
  maturity: string;
  include: boolean;
  linkedAsset: string;
  type: NonCashAsset["asset_type"];
  liquid: boolean;
  rmd: boolean;
  returnRate: string;
  vin: string;
}
/** Whether a new asset of this type starts out as money somebody could take out. Anything else has to be sold first. */
export const startsLiquid = (type: NonCashAsset["asset_type"]) => type === "investment" || type === "cryptocurrency";
export function holdingDraft(item?: Holding): HoldingDraft {
  const loan = item && "balance" in item ? item : undefined;
  const asset = item && "current_value" in item ? item : undefined;
  return {
    name: item?.name || "",
    amount: item ? String(holdingValue(item)) : "",
    institution: loan?.institution || "",
    rate: loan?.interest_rate == null ? "" : String(loan.interest_rate),
    payment: loan?.minimum_payment == null ? "" : String(loan.minimum_payment),
    due: loan?.payment_due_date ? String(loan.payment_due_date) : "",
    start: loan?.starting_balance == null ? "" : String(loan.starting_balance),
    opened: loan?.open_date || "",
    maturity: loan?.maturity_date || "",
    include: loan?.include_in_net_worth ?? true,
    linkedAsset: loan?.linked_non_cash_asset_id
      ? String(loan.linked_non_cash_asset_id)
      : "",
    type: asset?.asset_type || "investment",
    liquid: asset ? asset.is_liquid ?? false : startsLiquid("investment"),
    rmd: asset?.is_rmd_qualified ?? false,
    returnRate: String(asset?.estimated_return_percentage ?? 0),
    vin: asset?.vin || "",
  };
}
function amount(value: string, label: string, optional = false) {
  if (!value.trim() && optional) return null;
  const parsed = parseMoney(value);
  if (parsed === null || parsed < 0)
    throw new Error(
      `Enter ${label} as zero or more, with up to two decimal places.`,
    );
  return parsed;
}
function date(value: string) {
  if (!value) return null;
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    !Number.isFinite(Date.parse(value)) ||
    new Date(value).toISOString().slice(0, 10) !== value
  )
    throw new Error("Choose a valid calendar date.");
  return value;
}
/** Existing records send only changed fields, particularly balances and forecast metadata. */
export function prepareHolding(
  kind: HoldingKind,
  draft: HoldingDraft,
  original?: Holding,
  balanceOnly = false,
) {
  const current = amount(
    draft.amount,
    kind === "loans" ? "the amount owed" : "the current value",
  );
  const payload: Record<string, unknown> = {
    [kind === "loans" ? "balance" : "current_value"]: current,
  };
  if (!balanceOnly) {
    if (!draft.name.trim() || draft.name.trim().length > 255)
      throw new Error("Enter a name of 255 characters or fewer.");
    payload.name = draft.name.trim();
    if (kind === "loans") {
      const rate = amount(draft.rate, "the annual interest rate", true);
      if (rate !== null && rate > 100)
        throw new Error("Enter an annual interest rate between 0 and 100%.");
      if (
        draft.due &&
        (!/^\d+$/.test(draft.due) ||
          Number(draft.due) < 1 ||
          Number(draft.due) > 31)
      )
        throw new Error("Choose a payment day from 1 to 31.");
      if (
        draft.linkedAsset &&
        (!/^\d+$/.test(draft.linkedAsset) ||
          !Number.isSafeInteger(Number(draft.linkedAsset)) ||
          Number(draft.linkedAsset) <= 0)
      )
        throw new Error("Choose a valid asset.");
      Object.assign(payload, {
        institution: draft.institution.trim() || null,
        interest_rate: rate,
        minimum_payment: amount(draft.payment, "the monthly payment", true),
        payment_due_date: draft.due ? Number(draft.due) : null,
        starting_balance: amount(draft.start, "the starting debt", true),
        open_date: date(draft.opened),
        maturity_date: date(draft.maturity),
        include_in_net_worth: draft.include,
        linked_non_cash_asset_id: draft.linkedAsset
          ? Number(draft.linkedAsset)
          : null,
      });
    } else {
      if (
        ![
          "investment",
          "real_estate",
          "vehicle",
          "art",
          "insurance",
          "collectibles",
          "cryptocurrency",
          "other",
        ].includes(draft.type)
      )
        throw new Error("Choose an asset type.");
      if (
        original &&
        "rentcast_enabled" in original &&
        original.rentcast_enabled &&
        draft.type !== original.asset_type
      )
        throw new Error(
          "Turn off automatic property valuations in this property’s details before changing this asset’s type.",
        );
      const rate = Number(draft.returnRate);
      if (
        !/^-?\d+(\.\d{0,2})?$/.test(draft.returnRate) ||
        rate < -100 ||
        rate > 100
      )
        throw new Error("Enter a forecast assumption between −100 and 100%.");
      Object.assign(payload, {
        asset_type: draft.type,
        is_liquid: draft.liquid,
        is_rmd_qualified: draft.rmd,
        estimated_return_percentage: rate,
      });
      const savedVin = (original && "vin" in original && original.vin) || "";
      if (draft.type !== "vehicle") {
        if (savedVin) payload.vin = null;
      } else if (draft.vin !== savedVin) {
        // A VIN saved before these checks existed never blocks an unrelated edit.
        const { vin, error } = checkVin(draft.vin);
        if (error) throw new Error(error);
        payload.vin = vin;
      }
    }
  }
  if (original)
    for (const key of Object.keys(payload)) {
      if (
        payload[key] ===
          (original as unknown as Record<string, unknown>)[key] ||
        (typeof payload[key] === "number" &&
          payload[key] ===
            Number((original as unknown as Record<string, unknown>)[key]) &&
          (original as unknown as Record<string, unknown>)[key] != null)
      )
        delete payload[key];
    }
  return payload;
}
