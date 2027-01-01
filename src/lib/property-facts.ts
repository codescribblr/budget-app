import type { NonCashAsset } from "./types";
import { cents, money } from "./new-look";

export interface PropertyFact {
  label: string;
  value: string;
  note?: string;
}
const amount = (value: unknown) => {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
};
const text = (value: unknown) =>
  typeof value === "string" && value.trim() ? value.trim() : null;

/** What the valuation service has on file, flagged where it disagrees with what the person entered. */
export function propertyFacts(
  subject: Record<string, unknown> | null | undefined,
  asset: Pick<
    NonCashAsset,
    "bedrooms" | "bathrooms" | "square_footage" | "property_type" | "current_value"
  >,
): PropertyFact[] {
  if (!subject) return [];
  const facts: PropertyFact[] = [];
  const add = (label: string, value: string | null, note?: string | null) => {
    if (value) facts.push({ label, value, ...(note ? { note } : {}) });
  };
  const measured = (
    label: string,
    found: unknown,
    entered: number | null | undefined,
  ) => {
    const value = amount(found);
    if (value === null) return;
    add(
      label,
      value.toLocaleString("en-US"),
      entered != null && Number(entered) !== value
        ? `You entered ${Number(entered).toLocaleString("en-US")}`
        : null,
    );
  };
  const type = text(subject.propertyType);
  add(
    "Type",
    type,
    type && asset.property_type && asset.property_type !== type
      ? `You entered ${asset.property_type}`
      : null,
  );
  measured("Beds", subject.bedrooms, asset.bedrooms);
  measured("Baths", subject.bathrooms, asset.bathrooms);
  measured("Square feet", subject.squareFootage, asset.square_footage);
  const lot = amount(subject.lotSize);
  if (lot)
    add(
      "Lot size",
      `${lot.toLocaleString("en-US")} sq ft`,
      lot >= 4356 ? `${(lot / 43560).toFixed(2)} acres` : null,
    );
  add("Year built", amount(subject.yearBuilt)?.toFixed(0) ?? null);
  add("County", text(subject.county));
  const price = amount(subject.lastSalePrice);
  const sold = text(subject.lastSaleDate);
  // Sale dates are calendar dates, so read them in UTC or they can slip a day.
  const date =
    sold && Number.isFinite(Date.parse(sold))
      ? new Date(sold).toLocaleDateString("en-US", {
          month: "short",
          year: "numeric",
          timeZone: "UTC",
        })
      : null;
  const change = price
    ? (cents(Number(asset.current_value)) - cents(price)) / 100
    : 0;
  add(
    "Last sale",
    price ? [money(price), date].filter(Boolean).join(" · ") : date,
    price && change
      ? `Your value is ${money(Math.abs(change))} ${change > 0 ? "higher" : "lower"}`
      : null,
  );
  return facts;
}
