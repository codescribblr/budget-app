"use client";
import { revealPopupFeedback } from "@/components/new-look/use-popup-viewport";
import { useRef, useState } from "react";
import { ArrowRight } from "lucide-react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import TagSelector, { useTagList } from "@/components/tags/TagSelector";
import { useFeature } from "@/contexts/FeatureContext";
import { BudgetRequestError } from "@/lib/budget-request";
import { money } from "@/lib/new-look";
import { parseLocalDate } from "@/lib/date-utils";
import { allTags } from "@/lib/split-tags";
import {
  filterCategoriesForTransactionSelect,
  sortCategoriesForTransactionSelect,
} from "@/lib/transaction-categories";
import type { Category } from "@/lib/types";
import {
  combinesSplits,
  correctionChanges,
  correctionImpact,
  correctionPatchSchema,
  type CorrectionRecord,
  type CorrectionResult,
  type TransactionCorrection,
} from "@/lib/transaction-corrections";
import { useBudget, useUnsavedChanges } from "./budget-context";
import { useMoneyCommand } from "./use-money-command";
import { NativeSelect } from "./native-select";
import { BudgetEffect, effectText } from "./budget-effect";

const dateLabel = (value: string) =>
  parseLocalDate(value)?.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  }) ?? value;
const direction = (value: string) =>
  value === "income" ? "Money in" : "Money out";
const statusLabel = (value: boolean) =>
  value ? "Historical · reports only" : "Affects envelope balances";
const count = (n: number) => `${n} transaction${n === 1 ? "" : "s"}`;
const envelopeLabel = (record: CorrectionRecord) =>
  [...new Set(record.splits.map((split) => split.category_name))].join(", ") ||
  "No envelope";

/** Keep the evidence beside the decision, including every value in a mixed selection. */
function CurrentValues({
  id,
  label,
  values,
}: {
  id: string;
  label: string;
  values: string[];
}) {
  const groups = new Map<string, number>();
  for (const value of values) groups.set(value, (groups.get(value) ?? 0) + 1);
  return (
    <div
      id={id}
      className="nl-correction-current"
      role="group"
      aria-label={`Current ${label}`}
    >
      <span className="nl-correction-current-label">
        Current{groups.size > 1 ? " · mixed" : ""}
      </span>
      <ul tabIndex={groups.size > 4 ? 0 : undefined}>
        {[...groups].map(([value, count]) => (
          <li key={value}>
            <span>{value}</span>
            <small>
              {values.length === 1
                ? "1 transaction"
                : groups.size === 1
                  ? `All ${count}`
                  : `${count} of ${values.length}`}
            </small>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** One place to change several transactions. An envelope or tags save right away.
 * Anything else shows what each one was and will be first. */
export function TransactionCorrections({
  records,
  categories,
  onClose,
  onApplied,
}: {
  records: CorrectionRecord[];
  /** Archived ones too, so the effect on them shows. */
  categories: Category[];
  onClose: () => void;
  onApplied: () => void;
}) {
  const { data, canEdit } = useBudget();
  const command = useMoneyCommand(data!.identity.activeAccountId);
  const tagsEnabled = useFeature("tags");
  const tagList = useTagList(tagsEnabled);
  // Keep the reviewed version even when the list behind this dialog refreshes.
  const [originals, setOriginals] = useState(records);
  const [step, setStep] = useState<"choose" | "review">("choose");
  const [envelope, setEnvelope] = useState("");
  const [tagIds, setTagIds] = useState<number[]>([]);
  const [account, setAccount] = useState("");
  const [changeDate, setChangeDate] = useState(false);
  const [date, setDate] = useState("");
  const [type, setType] = useState("");
  const [historical, setHistorical] = useState("");
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const [error, setError] = useState("");
  const [latest, setLatest] = useState<CorrectionRecord[] | null>(null);
  const [discard, setDiscard] = useState(false);
  const [notice, setNotice] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const patch: TransactionCorrection = {
    ...(envelope
      ? { category_id: envelope === "none" ? null : Number(envelope) }
      : {}),
    ...(tagIds.length ? { add_tag_ids: tagIds } : {}),
    ...(account
      ? {
          account_id: account.startsWith("account-")
            ? Number(account.slice(8))
            : null,
          credit_card_id: account.startsWith("card-")
            ? Number(account.slice(5))
            : null,
        }
      : {}),
    ...(changeDate ? { date } : {}),
    ...(type ? { transaction_type: type as "income" | "expense" } : {}),
    ...(historical ? { is_historical: historical === "historical" } : {}),
  };
  const dirty = Object.keys(patch).length > 0;
  const needsReview = !!account || changeDate || !!type || !!historical;
  useUnsavedChanges(dirty && !saving);
  const changed = originals.filter(
    (record) => correctionChanges(record, patch).length > 0,
  );
  const impact = correctionImpact(changed, patch, categories);
  const combined = changed.filter((r) => combinesSplits(r, patch)).length;
  const envelopeName = (id: number | null) =>
    id === null
      ? "No envelope"
      : (categories.find((c) => c.id === id)?.name ?? "Envelope");
  const tagName = (id: number) =>
    tagList.tags.find((tag) => tag.id === id)?.name ?? "Tag";
  const accountName = (
    record: Pick<CorrectionRecord, "account_id" | "credit_card_id">,
  ) =>
    record.account_id
      ? (data!.accounts.find((a) => a.id === record.account_id)?.name ??
        "Bank account")
      : record.credit_card_id
        ? (data!.cards.find((c) => c.id === record.credit_card_id)?.name ??
          "Credit card")
        : "No account";
  function move(next: typeof step) {
    setStep(next);
    setError("");
    setDiscard(false);
    requestAnimationFrame(() => {
      heading.current?.focus();
      scroller.current?.scrollTo({ top: 0 });
    });
  }
  function close() {
    if (busy.current) return;
    if (dirty || command.uncertain) setDiscard(true);
    else onClose();
  }
  function next() {
    if (!correctionPatchSchema.safeParse(patch).success) {
      setError(
        changeDate && !date
          ? "Choose the date to use for these transactions."
          : "Choose at least one change and check the date.",
      );
      return;
    }
    if (!changed.length) {
      setError(
        "These transactions already have those details. Choose something else or cancel.",
      );
      return;
    }
    if (changed.some((record) => !record.revision)) {
      setError("Reload the transaction list before changing these.");
      return;
    }
    if (needsReview) move("review");
    else void apply();
  }
  async function apply() {
    if (busy.current || !canEdit || latest || !changed.length) return;
    busy.current = true;
    setSaving(true);
    setError("");
    try {
      const result = await command.run<CorrectionResult>(
        "/api/transactions/corrections",
        {
          records: changed.map((record) => ({
            id: record.id,
            revision: record.revision,
          })),
          patch,
        },
      );
      if (
        !Number.isInteger(result.updated) ||
        !Array.isArray(result.transactionIds)
      )
        throw new Error(
          "Could not read the saved result. Refresh the transaction list before making further changes.",
        );
      toast.success(`${count(result.updated)} updated`, {
        description: effectText(impact) || undefined,
      });
      onApplied();
      onClose();
    } catch (err) {
      if (
        err instanceof BudgetRequestError &&
        err.code === "STALE_RECORD" &&
        Array.isArray(err.latest)
      )
        setLatest(err.latest);
      setError(
        err instanceof Error
          ? err.message
          : "Could not confirm the changes. Retry to safely finish the same change.",
      );
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }
  function useLatest() {
    if (!latest) return;
    const removed = changed.filter(
      (record) => !latest.some((item) => item.id === record.id),
    ).length;
    const attemptedIds = new Set(changed.map((record) => record.id));
    setOriginals(
      originals.flatMap((record) =>
        attemptedIds.has(record.id)
          ? latest.filter((item) => item.id === record.id)
          : [record],
      ),
    );
    setNotice(
      removed
        ? `${removed} removed transaction${removed === 1 ? " was" : "s were"} left out. Check the rest below.`
        : "This is the latest version of each one. Check it before you save.",
    );
    setLatest(null);
    move("review");
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent
        className="new-look nl-setup-dialog nl-corrections sm:max-w-2xl"
        onInteractOutside={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle ref={heading} tabIndex={-1}>
            {step === "review"
              ? "Check your changes"
              : `Edit ${count(originals.length)}`}
          </DialogTitle>
          <DialogDescription>
            {step === "review"
              ? "This is what each one was and what it will be. They’re saved together."
              : "Choose what to change. Everything else stays as it is, and they’re saved together."}
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (step === "choose") next();
            else void apply();
          }}
        >
          <div className="nl-setup-scroll" ref={scroller}>
            {step === "choose" ? (
              <div className="nl-correction-choose">
                <details className="nl-correction-selection">
                  <summary>View {count(originals.length)}</summary>
                  <ul className="nl-correction-records">
                    {originals.map((record) => (
                      <li key={record.id}>
                        <div className="nl-correction-record-title">
                          <strong>{record.description}</strong>
                          <span>{money(record.total_amount)}</span>
                        </div>
                        <dl>
                          <div>
                            <dt>Envelope</dt>
                            <dd>{envelopeLabel(record)}</dd>
                          </div>
                          <div>
                            <dt>Account</dt>
                            <dd>{accountName(record)}</dd>
                          </div>
                          <div>
                            <dt>Date</dt>
                            <dd>{dateLabel(record.date)}</dd>
                          </div>
                          <div>
                            <dt>Direction</dt>
                            <dd>{direction(record.transaction_type)}</dd>
                          </div>
                          <div>
                            <dt>Status</dt>
                            <dd>{statusLabel(record.is_historical)}</dd>
                          </div>
                        </dl>
                      </li>
                    ))}
                  </ul>
                </details>
                <fieldset
                  disabled={saving || !canEdit || command.uncertain}
                  className="nl-form nl-correction-fields"
                >
                  <div className="nl-correction-field">
                    <label htmlFor="bulk-envelope">Envelope</label>
                    <CurrentValues
                      id="bulk-envelope-current"
                      label="envelopes"
                      values={originals.map(envelopeLabel)}
                    />
                    <NativeSelect
                      id="bulk-envelope"
                      aria-describedby="bulk-envelope-current"
                      className="nl-select"
                      value={envelope}
                      onChange={(e) => setEnvelope(e.target.value)}
                    >
                      <option value="">Keep each transaction’s envelope</option>
                      <option value="none">No envelope</option>
                      <optgroup label="Envelopes">
                        {sortCategoriesForTransactionSelect(
                          filterCategoriesForTransactionSelect(categories),
                        ).map((c) => {
                          const left = data!.categories.find(
                            (item) => item.id === c.id,
                          )?.current_balance;
                          return (
                            <option key={c.id} value={c.id}>
                              {c.name}
                              {!c.is_system && left !== undefined
                                ? ` · ${money(left)} left`
                                : ""}
                            </option>
                          );
                        })}
                      </optgroup>
                    </NativeSelect>
                    {combined > 0 && (
                      <small role="status">
                        {combined === 1
                          ? "One of these is split between envelopes. "
                          : `${combined} of these are split between envelopes. `}
                        {patch.category_id === null
                          ? "Saving takes them out of all of them."
                          : `Saving puts the full amount in ${envelopeName(patch.category_id!)}.`}
                      </small>
                    )}
                  </div>
                  {tagsEnabled && (
                    <div className="nl-correction-field nl-correction-tags">
                      <TagSelector
                        list={tagList}
                        label="Add tags"
                        placeholder="Choose tags to add…"
                        selectedTagIds={tagIds}
                        onChange={setTagIds}
                      />
                      <small>The tags they already have stay.</small>
                    </div>
                  )}
                  {envelope && !needsReview && changed.length > 0 && (
                    <BudgetEffect impact={impact} />
                  )}
                  <details className="nl-correction-more">
                    <summary>Account, date and more</summary>
                    <div className="nl-correction-more-fields">
                      <div className="nl-correction-field">
                        <label htmlFor="bulk-account">Account or card</label>
                        <CurrentValues
                          id="bulk-account-current"
                          label="accounts"
                          values={originals.map(accountName)}
                        />
                        <NativeSelect
                          id="bulk-account"
                          aria-describedby="bulk-account-current"
                          className="nl-select"
                          value={account}
                          onChange={(e) => setAccount(e.target.value)}
                        >
                          <option value="">
                            Keep each transaction’s account
                          </option>
                          <optgroup label="Bank accounts">
                            {data!.accounts.map((a) => (
                              <option key={a.id} value={`account-${a.id}`}>
                                {a.name}
                              </option>
                            ))}
                          </optgroup>
                          <optgroup label="Credit cards">
                            {data!.cards.map((c) => (
                              <option key={c.id} value={`card-${c.id}`}>
                                {c.name}
                              </option>
                            ))}
                          </optgroup>
                          <option value="none">No account</option>
                        </NativeSelect>
                      </div>
                      <div className="nl-correction-date">
                        <label
                          className="nl-switch-label"
                          htmlFor="bulk-change-date"
                        >
                          <span>
                            Set a new date
                            <small>
                              Use the same date for every selected transaction.
                            </small>
                          </span>
                          <Switch
                            id="bulk-change-date"
                            aria-describedby="bulk-date-current"
                            checked={changeDate}
                            onCheckedChange={setChangeDate}
                          />
                        </label>
                        <CurrentValues
                          id="bulk-date-current"
                          label="dates"
                          values={originals.map((record) =>
                            dateLabel(record.date),
                          )}
                        />
                        {changeDate && (
                          <label>
                            New transaction date
                            <input
                              className="nl-input"
                              type="date"
                              value={date}
                              min="0001-01-01"
                              max="9999-12-31"
                              onChange={(e) => setDate(e.target.value)}
                              required
                            />
                          </label>
                        )}
                      </div>
                      <div className="nl-correction-field">
                        <label htmlFor="bulk-direction">Money direction</label>
                        <CurrentValues
                          id="bulk-direction-current"
                          label="money direction"
                          values={originals.map((record) =>
                            direction(record.transaction_type),
                          )}
                        />
                        <NativeSelect
                          id="bulk-direction"
                          aria-describedby="bulk-direction-current"
                          className="nl-select"
                          value={type}
                          onChange={(e) => setType(e.target.value)}
                        >
                          <option value="">
                            Keep each transaction’s direction
                          </option>
                          <option value="expense">
                            Money out · purchases & payments
                          </option>
                          <option value="income">
                            Money in · income & refunds
                          </option>
                        </NativeSelect>
                      </div>
                      <div className="nl-correction-field">
                        <label htmlFor="bulk-status">
                          Envelope balance treatment
                        </label>
                        <CurrentValues
                          id="bulk-status-current"
                          label="envelope balance treatment"
                          values={originals.map((record) =>
                            statusLabel(record.is_historical),
                          )}
                        />
                        <NativeSelect
                          id="bulk-status"
                          aria-describedby="bulk-status-current bulk-status-help"
                          className="nl-select"
                          value={historical}
                          onChange={(e) => setHistorical(e.target.value)}
                        >
                          <option value="">
                            Keep each transaction’s status
                          </option>
                          <option value="active">
                            Affects envelope balances
                          </option>
                          <option value="historical">
                            Historical · reports only
                          </option>
                        </NativeSelect>
                        <small id="bulk-status-help">
                          Historical transactions appear in reports without
                          changing money left in envelopes.
                        </small>
                      </div>
                    </div>
                  </details>
                </fieldset>
              </div>
            ) : (
              <div className="nl-correction-review">
                {notice && (
                  <p className="nl-notice" role="status">
                    {notice}
                  </p>
                )}
                <BudgetEffect impact={impact}>
                  <p className="nl-muted">
                    Recorded bank and card balances stay the same.
                    {patch.date &&
                      " Reports will use the new transaction date."}
                  </p>
                </BudgetEffect>
                <div className="nl-correction-preview-heading">
                  <h3>{count(changed.length)} to update</h3>
                  {originals.length > changed.length && (
                    <span>
                      {originals.length - changed.length} already{" "}
                      {originals.length - changed.length === 1
                        ? "matches"
                        : "match"}
                    </span>
                  )}
                </div>
                {changed.length ? (
                  <ul className="nl-correction-records">
                    {originals.map((record) => {
                      const next = { ...record, ...patch };
                      const changes = correctionChanges(record, patch);
                      const lines = [
                        {
                          label: "Envelope",
                          before: envelopeLabel(record),
                          after: envelopeName(patch.category_id ?? null),
                          changed: changes.some(
                            (c) => c.field === "category_id",
                          ),
                        },
                        {
                          label: "Tags",
                          before:
                            allTags(record)
                              .map((tag) => tag.name)
                              .join(", ") || "None",
                          after: [
                            ...new Set([
                              ...allTags(record).map((tag) => tag.name),
                              ...tagIds.map(tagName),
                            ]),
                          ].join(", "),
                          changed: changes.some(
                            (c) => c.field === "add_tag_ids",
                          ),
                          optional: true,
                        },
                        {
                          label: "Account",
                          before: accountName(record),
                          after: accountName(next),
                          changed: changes.some(
                            (c) =>
                              c.field === "account_id" ||
                              c.field === "credit_card_id",
                          ),
                        },
                        {
                          label: "Date",
                          before: dateLabel(record.date),
                          after: dateLabel(next.date),
                          changed: changes.some((c) => c.field === "date"),
                        },
                        {
                          label: "Direction",
                          before: direction(record.transaction_type),
                          after: direction(next.transaction_type),
                          changed: changes.some(
                            (c) => c.field === "transaction_type",
                          ),
                        },
                        {
                          label: "Status",
                          before: statusLabel(record.is_historical),
                          after: statusLabel(next.is_historical),
                          changed: changes.some(
                            (c) => c.field === "is_historical",
                          ),
                        },
                      ];
                      return (
                        <li key={record.id}>
                          <div className="nl-correction-record-title">
                            <strong>{record.description}</strong>
                            <span>{money(record.total_amount)}</span>
                          </div>
                          {!changes.length && <p>No changes needed</p>}
                          <dl>
                            {lines
                              .filter((line) => line.changed || !line.optional)
                              .map((line) => (
                                <div key={line.label}>
                                  <dt>{line.label}</dt>
                                  <dd>
                                    <span>{line.before}</span>
                                    {line.changed ? (
                                      <>
                                        <ArrowRight
                                          size={13}
                                          aria-label="changes to"
                                        />
                                        <strong>{line.after}</strong>
                                      </>
                                    ) : (
                                      <small className="nl-correction-kept">
                                        Kept
                                      </small>
                                    )}
                                  </dd>
                                </div>
                              ))}
                          </dl>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="nl-notice">
                    Nothing is left to change. These already match, or were
                    removed. Go back to choose something else, or cancel.
                  </p>
                )}
              </div>
            )}
          </div>
          <div className="nl-setup-footer">
            {error && (
              <p className="nl-error" role="alert" ref={revealPopupFeedback}>
                {error}
              </p>
            )}
            {latest && (
              <button
                type="button"
                className="nl-secondary"
                onClick={useLatest}
              >
                Review latest records
              </button>
            )}
            {!canEdit && (
              <p className="nl-muted">
                Reconnect and refresh your budget to continue. Your choices are
                kept here.
              </p>
            )}
            {discard ? (
              <div
                className="nl-discard-prompt"
                role="alert"
                ref={revealPopupFeedback}
              >
                <p>
                  {command.uncertain
                    ? "The save may have reached the server. Retry to confirm its outcome, or close and check it when you return."
                    : "Discard these unsaved changes?"}
                </p>
                <div className="nl-form-actions">
                  <button
                    type="button"
                    className="nl-secondary"
                    autoFocus
                    onClick={() => setDiscard(false)}
                  >
                    {command.uncertain ? "Keep checking" : "Keep editing"}
                  </button>
                  <button
                    type="button"
                    className="nl-secondary"
                    onClick={onClose}
                  >
                    {command.uncertain ? "Close for now" : "Discard changes"}
                  </button>
                </div>
              </div>
            ) : (
              <div className="nl-form-actions">
                <button
                  type="button"
                  className="nl-secondary"
                  disabled={saving}
                  onClick={close}
                >
                  Cancel
                </button>
                {step === "review" && !command.uncertain && (
                  <button
                    type="button"
                    className="nl-secondary"
                    disabled={saving || !!latest}
                    onClick={() => move("choose")}
                  >
                    Back
                  </button>
                )}
                <button
                  type="submit"
                  className="nl-primary"
                  disabled={
                    saving ||
                    !canEdit ||
                    !!latest ||
                    (step === "choose" ? !dirty : !changed.length)
                  }
                >
                  {saving
                    ? "Saving…"
                    : command.uncertain
                      ? "Retry & confirm changes"
                      : step === "choose" && needsReview
                        ? "Check changes"
                        : `Save ${count(changed.length || originals.length)}`}
                </button>
              </div>
            )}
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
