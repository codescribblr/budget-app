"use client";
import Link from "next/link";
import { ArrowRight, Wallet } from "lucide-react";
import type { IncomeStream, NonCashAsset } from "@/lib/types";
import { assetIncome } from "@/lib/long-term-planning";
import { money } from "@/lib/new-look";

/** Rent, dividends or other income linked to an asset. Nothing shows when none is linked. */
export function AssetIncome({
  asset,
  streams,
  onRetry,
}: {
  asset: NonCashAsset;
  /** Null when income couldn't load. */
  streams: IncomeStream[] | null;
  onRetry: () => void;
}) {
  const income = assetIncome(asset, streams ?? []);
  if (streams && !income.streams.length) return null;
  return (
    <section className="nl-panel">
      <h2 className="nl-icon-heading">
        <Wallet size={18} />
        Income from this asset
      </h2>
      {!streams ? (
        <p role="alert">
          Linked income couldn’t load.{" "}
          <button className="nl-text-button" onClick={onRetry}>
            Try again
          </button>
        </p>
      ) : (
        <>
          {income.streams.map((stream) => (
            <div className="nl-income-line" key={stream.id}>
              <div>
                <span>{stream.name}</span>
                {!stream.include_in_budget && (
                  <small>Not in your monthly plan</small>
                )}
              </div>
              <strong>{money(Number(stream.annual_income) / 12)} a month</strong>
            </div>
          ))}
          <p>
            {money(income.yearly)} a year before tax
            {income.percentOfValue
              ? `, about ${income.percentOfValue.toFixed(1)}% of what it’s worth`
              : ""}
            . If your retirement forecast sells this asset, this income stops
            too.
          </p>
          <Link className="nl-secondary" href="/new/income">
            Manage income <ArrowRight size={15} />
          </Link>
        </>
      )}
    </section>
  );
}
