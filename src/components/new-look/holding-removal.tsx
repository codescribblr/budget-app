"use client";
import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import type { GoalWithDetails, Loan, NonCashAsset } from "@/lib/types";
import {
  holdingEndpoint,
  isPaidOff,
  loanFinishEffects,
  type Holding,
} from "@/lib/long-term-planning";
import { money } from "@/lib/new-look";
import { BudgetRequestError } from "@/lib/budget-request";
import { budgetRequest, useBudget } from "./budget-context";
import { guardedMetadata } from "./record-guard";
import { SetupDialog } from "./setup-dialog";

/** Permanent removal for a loan or an asset. A goal that depends on it always blocks the removal. */
export function HoldingRemoval({
  original,
  latest,
  goals,
  linkedAsset,
  loans,
  onPaidOff,
  onClose,
  onRefresh,
  onRemoved,
}: {
  original: Holding;
  latest?: Holding;
  goals: GoalWithDetails[];
  /** For a loan: what it finances, and every loan that could share it. */
  linkedAsset?: NonCashAsset;
  loans: Loan[];
  onPaidOff: () => void;
  onClose: () => void;
  onRefresh: () => Promise<void>;
  onRemoved: () => void;
}) {
  const { data, canEdit, refresh } = useBudget();
  const [name, setName] = useState("");
  const [blocked, setBlocked] = useState(false);
  const loan = "balance" in original ? original : null;
  const noun = loan ? "loan" : "asset";
  const stale = !latest || original.revision !== latest.revision;
  const inUse = goals.length > 0;
  return (
    <SetupDialog
      title={`Remove this ${noun} permanently?`}
      description={original.name}
      destructive
      dirty={!!name}
      canEdit={canEdit}
      saveDisabled={stale || blocked || inUse}
      saveLabel={`Remove ${noun}`}
      onClose={onClose}
      onSave={async () => {
        if (!data || name !== original.name)
          throw new Error(
            `Type the ${noun} name exactly to confirm removal.`,
          );
        try {
          await budgetRequest(
            `${holdingEndpoint(loan ? "loans" : "investments")}/${original.id}`,
            guardedMetadata(original, data.identity.activeAccountId),
            "DELETE",
          );
        } catch (error) {
          setBlocked(true);
          await onRefresh().catch(() => {});
          if (error instanceof BudgetRequestError && error.code === "STALE_RECORD")
            throw new Error("Nothing was removed.");
          throw error;
        }
        toast.success(
          loan
            ? "Loan removed. Assets, transactions, and envelopes were kept."
            : "Asset removed. Loans, transactions, and envelopes were kept.",
        );
        await refresh().catch(() => {});
        onRemoved();
      }}
    >
      {(stale || blocked) && (
        <p className="nl-notice" role="alert">
          {stale
            ? `This ${noun} changed or was removed elsewhere. Close this dialog and review the latest details before removing it.`
            : `Close this dialog and check the ${noun} before trying again. The removal may already have completed.`}
        </p>
      )}
      {inUse && (
        <div className="nl-notice" role="alert">
          <strong>A goal still uses this {noun}.</strong>
          <p>
            {loan
              ? "Removing the loan would take the goal with it. Mark the loan as paid off to keep both, or remove the goal first."
              : "It cannot be removed while a goal depends on it. You can update its recorded value and keep its history instead."}
          </p>
          {goals.map((goal) => (
            <p key={goal.id}>
              <Link href={`/new/goals?goal=${goal.id}`}>{goal.name} →</Link>
            </p>
          ))}
        </div>
      )}
      {loan ? (
        <>
          {!inUse && (
            <LoanEffects loan={loan} asset={linkedAsset} loans={loans} />
          )}
          {isPaidOff(loan) ? (
            <p>
              This loan is already at $0, so it doesn’t count against you. Keep
              it if you want a record of paying it off.
            </p>
          ) : (
            <div className="nl-effects-alternative">
              <p>
                <strong>Did you pay it off?</strong> Mark it as paid instead.
                You keep {inUse ? "the loan, the goal and" : "the loan and"} its
                history, and your net worth comes out the same.
              </p>
              <button
                type="button"
                className="nl-secondary"
                disabled={stale || blocked}
                onClick={onPaidOff}
              >
                I paid it off
              </button>
            </div>
          )}
        </>
      ) : (
        !inUse && <AssetEffects asset={original as NonCashAsset} />
      )}
      {!inUse && (
        <label>
          Type “{original.name}” to confirm
          <input
            autoComplete="off"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
      )}
    </SetupDialog>
  );
}
function LoanEffects({
  loan,
  asset,
  loans,
}: {
  loan: Loan;
  asset?: NonCashAsset;
  loans: Loan[];
}) {
  const effects = loanFinishEffects(loan, asset, loans);
  const paid = isPaidOff(loan);
  return (
    <>
      <p>
        This deletes the loan and its balance history. It can’t be undone. Your
        transactions and envelopes stay the same
        {asset ? `, and so does ${asset.name}` : ""}.
      </p>
      <dl className="nl-effects">
        <div>
          <dt>Debt on your records</dt>
          <dd>{paid ? "No change" : `${money(Number(loan.balance))} less`}</dd>
        </div>
        <div>
          <dt>
            Net worth today
            <small>Earlier months keep the numbers they had.</small>
          </dt>
          <dd>
            {effects.netWorth > 0
              ? `${money(effects.netWorth)} higher`
              : "No change"}
          </dd>
        </div>
        {effects.asset && (
          <div>
            <dt>What you own of {effects.asset.name}</dt>
            <dd>
              {effects.asset.equityBefore === effects.asset.equityAfter
                ? "No change"
                : `${money(effects.asset.equityBefore)} → ${money(effects.asset.equityAfter)}`}
            </dd>
          </div>
        )}
      </dl>
    </>
  );
}
function AssetEffects({ asset }: { asset: NonCashAsset }) {
  return (
    <>
      <p>
        This deletes the asset, its value-change history, and saved property
        estimates. Automatic valuation updates stop. This cannot be undone.
      </p>
      <p>
        Linked loans and income sources stay, but lose their link to this asset.
        Loan balances do not change. Your transactions and envelope balances
        stay the same.
      </p>
      <div className="nl-setup-preview">
        <span>Effect on current net worth</span>
        <strong>
          {Number(asset.current_value) > 0
            ? `${money(Number(asset.current_value))} less`
            : "No change"}
        </strong>
        <small>
          This does not add sale proceeds or change Available to save. Earlier
          net worth snapshots remain.
        </small>
      </div>
      <p>
        If you sold the asset, consider recording a value of $0 to preserve its
        history. Record sale proceeds and any loan payoff separately.
        {asset.rentcast_enabled &&
          " Turn off automatic property valuations first so the value stays at $0."}
      </p>
    </>
  );
}
