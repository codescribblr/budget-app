import { toast } from "sonner";
import { useUnsavedChanges } from "../budget-context";
import { useState } from "react";
import { ArrowRight, LoaderCircle, Undo2 } from "lucide-react";
import { envelopePurposes, type EnvelopeSetupDraft } from "@/lib/budget-setup";
import {
  editPlanDraft,
  planDraft,
  planIssues,
  type PlanRow,
} from "@/lib/envelope-plan-draft";
import { cents, parseMoney } from "@/lib/new-look";
import { NativeSelect } from "../native-select";
import type { EnvelopePlan } from "../use-envelope-plan";
import {
  MoneyField,
  PlannerDialog,
  Totals,
  money,
  name,
  type TotalsProps,
} from "./shared";

export function Editor({
  draft,
  issues,
  plan,
  edit,
  row,
}: {
  draft: EnvelopeSetupDraft;
  issues: PlanRow["issues"];
  plan: EnvelopePlan;
  edit: (patch: Partial<EnvelopeSetupDraft>) => void;
  row?: PlanRow;
}) {
  const locked = plan.saving || !plan.canEdit || row?.editable === false;
  const amountsLocked = locked || row?.planEditable === false;
  const error = (key: keyof EnvelopeSetupDraft) =>
    issues[key] && <small role="alert">{issues[key]}</small>;
  const field = (key: "monthly" | "annual" | "target", title: string) => (
    <div className="form-field">
      <span>{title}</span>
      <MoneyField
        label={title}
        amount={draft[key]}
        disabled={amountsLocked}
        problem={issues[key]}
        onEdit={(amount) => edit({ [key]: amount })}
      />
      {error(key)}
    </div>
  );
  return (
    <div className="editor">
      <div className="form-field">
        <label>
          Envelope name
          <input
            disabled={locked}
            value={draft.name}
            maxLength={100}
            placeholder="e.g., School supplies"
            onChange={(ev) => edit({ name: ev.target.value })}
          />
        </label>
        {error("name")}
      </div>
      <div className="form-field">
        <label>
          Purpose
          <NativeSelect
            disabled={!plan.advanced || locked}
            value={draft.purpose}
            onChange={(ev) =>
              edit({
                purpose: ev.target.value as EnvelopeSetupDraft["purpose"],
              })
            }
          >
            {envelopePurposes
              .filter((p) => p.value !== "system")
              .map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
          </NativeSelect>
        </label>
        {error("purpose")}
      </div>
      <div className="pair">
        {field("monthly", "Monthly budget")}
        {draft.purpose === "target_balance" ? (
          field("target", "Target balance")
        ) : draft.purpose === "accumulation" ? (
          field("annual", "Yearly target")
        ) : (
          <div className="form-field">
            <span>Per year</span>
            <output>{money(parseMoney(draft.annual))}</output>
          </div>
        )}
      </div>
      <p className="hint">
        {draft.purpose === "accumulation"
          ? "Edit either amount. The monthly share is rounded to the nearest cent."
          : draft.purpose === "target_balance"
            ? "Contribute each month until you reach the target."
            : "Your budget guides future funding. Changing it won’t move any money."}
      </p>
      <div className="form-field">
        <label>
          Notes
          <textarea
            disabled={locked}
            rows={2}
            maxLength={5000}
            placeholder="What should this envelope cover?"
            value={draft.notes}
            onChange={(ev) => edit({ notes: ev.target.value })}
          />
        </label>
        {error("notes")}
      </div>
      {plan.priorityEnabled && (
        <div className="form-field priority">
          <label>
            Funding priority
            <NativeSelect
              disabled={locked}
              value={draft.priority}
              onChange={(ev) => edit({ priority: Number(ev.target.value) })}
            >
              {Array.from({ length: 10 }, (_, i) => (
                <option key={i} value={i + 1}>
                  {i + 1}
                  {i === 0 ? " · Fund first" : i === 9 ? " · Fund last" : ""}
                </option>
              ))}
            </NativeSelect>
          </label>
        </div>
      )}
      {error("priority")}
    </div>
  );
}

export function NewEnvelope({
  plan,
  totals,
  close,
  onAdd,
}: {
  plan: EnvelopePlan;
  totals: TotalsProps;
  close: () => void;
  onAdd: (id: number) => void;
}) {
  const [draft, set] = useState(() => planDraft(null)),
    [tried, mark] = useState(false);
  const dirty = JSON.stringify(draft) !== JSON.stringify(planDraft(null));
  useUnsavedChanges(dirty);
  function cancel() {
    if (!dirty || window.confirm("Discard this new envelope?")) close();
  }
  const issues = planIssues(draft, plan.rows.map(name));
  const amount = parseMoney(draft.monthly);
  const projected =
    totals.budget == null || amount == null || issues.monthly
      ? null
      : (cents(totals.budget) + cents(amount)) / 100;
  return (
    <PlannerDialog title="New envelope" close={cancel}>
      <form
        onSubmit={(ev) => {
          ev.preventDefault();
          mark(true);
          if (plan.canEdit && !Object.keys(issues).length)
            onAdd(plan.add(draft));
        }}
      >
        <div className="dialog-body">
          <Editor
            draft={draft}
            plan={plan}
            edit={(patch) => set((prev) => editPlanDraft(prev, patch))}
            issues={tried ? issues : {}}
          />
          <Totals {...totals} budget={projected} />
        </div>
        <div className="actions">
          <button type="button" className="outline" onClick={cancel}>
            Cancel
          </button>
          <button className="primary" disabled={!plan.canEdit}>
            Add to draft
          </button>
        </div>
      </form>
    </PlannerDialog>
  );
}

export function RowProblem({
  row,
  plan,
}: {
  row: PlanRow;
  plan: EnvelopePlan;
}) {
  if (!row.error) return null;
  const latest = planDraft(row.category);
  return (
    <div className="plan-problem">
      <p role="alert">{row.error}</p>
      {row.conflict && row.editable && (
        <>
          <p>Latest saved version</p>
          <p>
            {latest.name} ·{" "}
            {envelopePurposes.find((p) => p.value === latest.purpose)?.label} ·{" "}
            {money(parseMoney(latest.monthly))}/month
            {latest.purpose === "accumulation" &&
              " · " + money(parseMoney(latest.annual)) + "/year"}
            {latest.purpose === "target_balance" &&
              " · " + money(parseMoney(latest.target)) + " target"}
            {plan.priorityEnabled && " · Priority " + latest.priority}
          </p>
          {latest.notes !== row.draft.notes && (
            <p>{latest.notes || "No notes"}</p>
          )}
          <button
            type="button"
            className="textbtn"
            disabled={plan.saving}
            onClick={() => plan.rebase(row.id)}
          >
            Keep my edits on the latest version
          </button>
          <button
            type="button"
            className="textbtn"
            disabled={plan.saving}
            onClick={() => plan.revert(row.id)}
          >
            Use latest version
          </button>
        </>
      )}
    </div>
  );
}
function summary(row: PlanRow) {
  if (!row.original) return "New envelope";
  const before = planDraft(row.original);
  const labels = {
    name: "Name",
    notes: "Notes",
    purpose: "Purpose",
    target: "Balance target",
    priority: "Priority",
    annual: "Yearly target",
    monthly: "Monthly budget",
  };
  return (Object.keys(labels) as (keyof typeof labels)[])
    .filter((k) => {
      if (k === "target" && row.draft.purpose !== "target_balance")
        return false;
      if (k === "annual" && row.draft.purpose !== "accumulation") return false;
      if (k === "target" || k === "monthly" || k === "annual")
        return parseMoney(before[k]) !== parseMoney(row.draft[k]);
      return before[k] !== row.draft[k];
    })
    .map((k) => labels[k])
    .join(", ");
}
export function Review({
  plan,
  totals,
  close,
  open,
  discard,
}: {
  plan: EnvelopePlan;
  totals: TotalsProps;
  close: () => void;
  open: (id: number) => void;
  discard: () => void;
}) {
  return (
    <PlannerDialog title="Review changes" close={close} busy={plan.saving}>
      <div className="dialog-body">
        <p>
          These changes update your envelopes and future funding. Your available
          balances stay the same.
        </p>
        <div>
          {plan.changed.map((row) => (
            <div key={row.id}>
              <div className="change-line">
                <button
                  type="button"
                  disabled={plan.saving}
                  onClick={() => open(row.id)}
                >
                  <span>
                    <b>{name(row)}</b>
                    <small>{summary(row)}</small>
                    {Object.values(row.issues).map((issue, i) => (
                      <small key={i} className="negative">
                        {issue}
                      </small>
                    ))}
                  </span>
                  <span className="diff">
                    {row.original && (
                      <>
                        {money(parseMoney(planDraft(row.original).monthly))}
                        <ArrowRight size={14} />
                      </>
                    )}
                    <b>{money(row.monthly)}</b>
                  </span>
                </button>
                <button
                  type="button"
                  className="iconbtn"
                  aria-label={"Undo edits to " + name(row)}
                  disabled={plan.saving}
                  onClick={() => {
                    plan.revert(row.id);
                    if (plan.changed.length === 1) close();
                  }}
                >
                  <Undo2 size={16} />
                </button>
              </div>
              <RowProblem row={row} plan={plan} />
            </div>
          ))}
        </div>
        <Totals {...totals} />
        {plan.error && (
          <p className="negative" role="alert">
            {plan.error}
          </p>
        )}
        {!plan.canSave && !plan.saving && (
          <p className="hint">
            Check the marked envelopes and your editing access before saving.
          </p>
        )}
      </div>
      <div className="actions">
        <button className="textbtn" disabled={plan.saving} onClick={discard}>
          Discard all
        </button>
        <button className="outline" disabled={plan.saving} onClick={close}>
          Back
        </button>
        <button
          className="primary"
          aria-busy={plan.saving}
          disabled={!plan.canSave}
          onClick={async () => {
            if (await plan.save()) {
              toast.success("Envelope changes saved.");
              close();
            }
          }}
        >
          {plan.saving ? (
            <>
              <LoaderCircle className="spin" size={16} />
              Saving…
            </>
          ) : (
            "Save changes"
          )}
        </button>
      </div>
    </PlannerDialog>
  );
}
