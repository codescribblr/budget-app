"use client";
import { useState } from "react";
import Link from "next/link";
import { Car, Check, Copy, Pencil } from "lucide-react";
import { toast } from "sonner";
import type { Loan, NonCashAsset } from "@/lib/types";
import {
  assetStanding,
  isPaidOff,
  monthYear,
} from "@/lib/long-term-planning";
import { money } from "@/lib/new-look";
import { checkVin } from "@/lib/vin";

/** A vehicle's value next to what is owed on it, and the VIN when someone asks for it. */
export function VehicleDetails({
  asset,
  loans,
  loansEnabled,
  relatedError,
  canEdit,
  onEdit,
}: {
  asset: NonCashAsset;
  loans: Loan[];
  loansEnabled: boolean;
  relatedError: boolean;
  canEdit: boolean;
  onEdit: () => void;
}) {
  const standing = assetStanding(asset, loans);
  const value = Number(asset.current_value);
  const vin = asset.vin ? checkVin(asset.vin) : null;
  return (
    <section className="nl-panel nl-vehicle-panel">
      <p className="nl-eyebrow">Value and debt</p>
      <h2 className="nl-icon-heading">
        <Car size={20} />
        Where you stand
      </h2>
      {relatedError ? (
        <p>
          Loans couldn’t load, so what you owe isn’t shown. Use “Retry linked
          information” above.
        </p>
      ) : !loansEnabled ? (
        <p>
          Loan tracking is off.{" "}
          <Link href="/new/settings/features">Turn it on</Link> to see what you
          owe next to what it’s worth.
        </p>
      ) : !standing.loans.length ? (
        <p>
          No loan is linked to this vehicle. If you’re still paying for it, open{" "}
          <Link href="/new/loans">the loan</Link>, choose Edit details, and pick
          this vehicle as the financed asset.
        </p>
      ) : (
        <>
          <strong className="nl-vehicle-headline">
            {standing.owed <= 0
              ? "Paid off. It’s all yours."
              : standing.equity < 0
                ? `You owe ${money(-standing.equity)} more than it’s worth`
                : `${money(standing.equity)} of it is yours`}
          </strong>
          {standing.owed > 0 && (
            <>
              <div className="nl-meter" aria-hidden="true">
                <span style={{ width: `${standing.share}%` }} />
              </div>
              <p className="nl-vehicle-scale">
                <span>
                  {standing.equity < 0
                    ? `${money(value)} value`
                    : `${Math.round(standing.share)}% yours`}
                </span>
                <span>{money(standing.owed)} owed</span>
              </p>
            </>
          )}
          <ul className="nl-vehicle-loans">
            {standing.loans.map((loan) => (
              <li key={loan.id}>
                <div>
                  <Link href={`/new/loans/${loan.id}`}>{loan.name}</Link>
                  <small>
                    {isPaidOff(loan)
                      ? "Paid off"
                      : [
                          loan.minimum_payment != null
                            ? `${money(Number(loan.minimum_payment))} a month`
                            : null,
                          loan.interest_rate != null
                            ? `${Number(loan.interest_rate)}% interest`
                            : null,
                          loan.maturity_date
                            ? `ends ${monthYear(loan.maturity_date)}`
                            : null,
                        ]
                          .filter(Boolean)
                          .join(" · ") || "No payment details saved"}
                  </small>
                </div>
                <strong>{money(Number(loan.balance))}</strong>
              </li>
            ))}
          </ul>
        </>
      )}
      <div className="nl-vehicle-vin">
        <div>
          <span>VIN</span>
          {asset.vin ? (
            <code>{asset.vin}</code>
          ) : (
            <p>Handy for insurance, recalls and registration.</p>
          )}
          {vin?.year && <small>{vin.year} model year, read from the VIN</small>}
          {(vin?.error || vin?.warning) && (
            <small>
              This doesn’t follow the usual VIN pattern. Check it for a typo.
            </small>
          )}
        </div>
        {asset.vin ? (
          <CopyVin vin={asset.vin} />
        ) : (
          <button
            type="button"
            className="nl-secondary"
            disabled={!canEdit || relatedError}
            onClick={onEdit}
          >
            <Pencil size={14} />
            Add the VIN
          </button>
        )}
      </div>
    </section>
  );
}
function CopyVin({ vin }: { vin: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="nl-secondary"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(vin);
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        } catch {
          toast.error("Couldn’t copy. Select the VIN and copy it instead.");
        }
      }}
    >
      {copied ? <Check size={14} /> : <Copy size={14} />}
      <span aria-live="polite">{copied ? "Copied" : "Copy VIN"}</span>
    </button>
  );
}
