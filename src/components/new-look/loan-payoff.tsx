"use client";
import Link from "next/link";
import { toast } from "sonner";
import type { GoalWithDetails, Loan, NonCashAsset } from "@/lib/types";
import { isPaidOff, loanFinishEffects } from "@/lib/long-term-planning";
import { money } from "@/lib/new-look";
import { BudgetRequestError } from "@/lib/budget-request";
import { budgetRequest, useBudget } from "./budget-context";
import { guardedMetadata } from "./record-guard";
import { SetupDialog } from "./setup-dialog";

/** Sets a finished loan to $0 and keeps everything else about it. */
export function LoanPayoff({
  original,
  latest,
  goals,
  linkedAsset,
  loans,
  onClose,
  onRefresh,
}: {
  original: Loan;
  latest?: Loan;
  goals: GoalWithDetails[];
  linkedAsset?: NonCashAsset;
  loans: Loan[];
  onClose: () => void;
  onRefresh: () => Promise<void>;
}) {
  const { data, canEdit, refresh } = useBudget();
  const stale = !latest || original.revision !== latest.revision;
  const effects = loanFinishEffects(original, linkedAsset, loans);
  const payment = Number(original.minimum_payment || 0);
  const envelopes = goals.flatMap((g) =>
    g.funding_category && Number(g.funding_category.current_balance) > 0
      ? [g.funding_category]
      : [],
  );
  return (
    <SetupDialog
      title="Mark this loan as paid off?"
      description={original.name}
      dirty={false}
      allowUnchanged
      canEdit={canEdit}
      saveDisabled={stale}
      saveLabel="Mark as paid off"
      onClose={onClose}
      onSave={async () => {
        if (!data) throw new Error("Reload your budget before saving.");
        try {
          await budgetRequest(
            `/api/loans/${original.id}`,
            {
              balance: 0,
              ...guardedMetadata(original, data.identity.activeAccountId),
            },
            "PATCH",
          );
        } catch (error) {
          await onRefresh().catch(() => {});
          if (error instanceof BudgetRequestError && error.code === "STALE_RECORD")
            throw new Error("Nothing was saved.");
          throw error;
        }
        toast.success(`${original.name} is paid off.`);
        await Promise.all([
          onRefresh(),
          refresh().catch(() =>
            toast.error(
              "Saved, but budget totals could not refresh. Reload before making more changes.",
            ),
          ),
        ]);
      }}
    >
      {stale && (
        <p className="nl-notice" role="alert">
          {latest && isPaidOff(latest)
            ? "This loan is already marked as paid off. You can close this."
            : "This loan changed or was removed elsewhere. Close this dialog and review the latest details first."}
        </p>
      )}
      <p>
        Check that your lender shows $0 first. This updates your records only.
        It doesn’t send a payment or add a transaction.
      </p>
      <dl className="nl-effects">
        <div>
          <dt>Amount owed</dt>
          <dd>{money(Number(original.balance))} → $0.00</dd>
        </div>
        <div>
          <dt>
            Net worth
            <small>
              {original.include_in_net_worth
                ? "The final payment lowers your account balance separately."
                : "You chose to leave this loan out of net worth."}
            </small>
          </dt>
          <dd>
            {effects.netWorth > 0
              ? `${money(effects.netWorth)} higher`
              : "No change"}
          </dd>
        </div>
        {effects.asset && (
          <div>
            <dt>{effects.asset.name}</dt>
            <dd>
              {effects.asset.stillOwed > 0
                ? `${money(effects.asset.stillOwed)} still owed on other loans`
                : "All yours, nothing owed"}
            </dd>
          </div>
        )}
        {goals.map((goal) => (
          <div key={goal.id}>
            <dt>Goal: {goal.name}</dt>
            <dd>
              {goal.status === "paused"
                ? "Reaches 100%, stays paused"
                : "Reaches 100% and completes"}
            </dd>
          </div>
        ))}
        {payment > 0 && (
          <div>
            <dt>Minimum payment</dt>
            <dd>{money(payment)} a month freed up</dd>
          </div>
        )}
      </dl>
      {envelopes.map((envelope) => (
        <p key={envelope.id}>
          <Link href={`/new/budget/${envelope.id}`}>{envelope.name}</Link> still
          holds {money(Number(envelope.current_balance))}. It stays there until
          you move it.
        </p>
      ))}
      <p>
        The loan stays on your list with its full history. If you refinanced, do
        this for the old loan, then add the new one.
      </p>
    </SetupDialog>
  );
}
