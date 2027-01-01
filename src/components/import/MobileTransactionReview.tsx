"use client";
import { revealPopupFeedback } from "@/components/new-look/use-popup-viewport";
import { useEffect, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronRight,
  X,
  Plus,
  Trash2,
  SlidersHorizontal,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { OptionToggle } from "@/components/ui/option-toggle";
import { NativeSelect } from "@/components/new-look/native-select";
import TagSelector, { useTagList } from "@/components/tags/TagSelector";
import { removePart, tagPart, tagWhole } from "@/lib/split-tags";
import { useFeature } from "@/contexts/FeatureContext";
import CategorySuggestionPanel from "./CategorySuggestionPanel";
import type { CategorySuggestion } from "@/lib/import/categorization";
import { formatCurrency } from "@/lib/utils";
import { TransactionFlowAmount } from "@/components/new-look/transaction-flow-amount";
import type { Account, Category, CreditCard } from "@/lib/types";
import type { ParsedTransaction } from "@/lib/import-types";
import {
  filterCategoriesForTransactionSelect,
  sortCategoriesForTransactionSelect,
} from "@/lib/transaction-categories";
import {
  formatReviewDate,
  includeReviewedTransaction,
  isReviewDuplicate,
  reviewValidation,
} from "@/lib/import/mobile-review";

export default function MobileTransactionReview({
  transaction,
  categories,
  accounts,
  cards,
  position,
  total,
  onClose,
  onMove,
  onFinish,
  suggestion,
  onAI,
  aiBusy,
  onPreference,
}: {
  categories: Category[];
  accounts: Account[];
  cards: CreditCard[];
  transaction: ParsedTransaction;
  position: number;
  total: number;
  onClose: () => void;
  onMove: (direction: -1 | 1) => void;
  onFinish: (item: ParsedTransaction) => void | Promise<void>;
  suggestion?: CategorySuggestion;
  onAI?: () => void;
  aiBusy?: boolean;
  onPreference?: (value: boolean) => void;
}) {
  const [saving, setSaving] = useState(false);
  async function finish(item: ParsedTransaction) {
    if (saving) return;
    setSaving(true);
    try {
      await onFinish(item);
    } catch (e: any) {
      setError(e.message || "Could not save. Your changes are still here.");
    } finally {
      setSaving(false);
    }
  }
  const tagsEnabled = useFeature("tags");
  const tagList = useTagList(tagsEnabled);
  const [edits, setEdits] = useState<ParsedTransaction>(() => ({
    ...transaction,
    splits: transaction.splits.length
      ? transaction.splits.map((split) => ({ ...split }))
      : [{ categoryId: 0, categoryName: "", amount: transaction.amount }],
  }));
  useEffect(() => {
    setEdits((previous) => ({ ...previous, revision: transaction.revision }));
  }, [transaction.revision]);
  const [dirty, setDirty] = useState(false);
  const [editedEnvelope, setEditedEnvelope] = useState(false);
  const sameAccount =
    (edits.account_id ?? null) === (transaction.account_id ?? null) &&
    (edits.credit_card_id ?? null) === (transaction.credit_card_id ?? null);
  // An untouched suggestion belongs to the original account. Keep explicit
  // choices and splits, and restore the suggestion if the user switches back.
  const hidePrefill =
    !sameAccount &&
    !editedEnvelope &&
    !transaction.categoryReview &&
    edits.splits.length === 1 &&
    edits.splits[0].categoryId === transaction.categorization?.categoryId;
  const draft = hidePrefill
    ? { ...edits, splits: [{ categoryId: 0, categoryName: "", amount: edits.amount }] }
    : edits;
  const [discarding, setDiscarding] = useState(false);
  const [error, setError] = useState("");
  const [picker, setPicker] = useState<number | null>(null);
  const [categorySearch, setCategorySearch] = useState("");
  const [archived, setArchived] = useState(false);
  const [separate, setSeparate] = useState(false);
  const duplicate = isReviewDuplicate(transaction);
  const ready = reviewValidation(draft) === null;
  function change(update: Partial<ParsedTransaction>) {
    if (update.splits && update.amount === undefined) setEditedEnvelope(true);
    setEdits((previous) => ({ ...previous, ...update }));
    setDirty(true);
    setError("");
  }
  function close() {
    if (saving) return;
    if (dirty) setDiscarding(true);
    else onClose();
  }
  const accountValue = draft.account_id
    ? `account-${draft.account_id}`
    : draft.credit_card_id
      ? `card-${draft.credit_card_id}`
      : "none";
  const accountName =
    accounts.find((a) => a.id === draft.account_id)?.name ??
    cards.find((c) => c.id === draft.credit_card_id)?.name ??
    "No account assigned";
  const tagging = { tag_ids: draft.tag_ids ?? [], splits: draft.splits };
  const allocated = draft.splits.reduce((sum, split) => sum + split.amount, 0);
  const remaining = Math.round((draft.amount - allocated) * 100) / 100;
  function splitChange(
    index: number,
    changes: Partial<ParsedTransaction["splits"][number]>,
  ) {
    change({
      splits: draft.splits.map((split, i) =>
        i === index ? { ...split, ...changes, isAICategorized: false } : split,
      ),
    });
  }
  function include() {
    const problem = reviewValidation(draft);
    if (problem) {
      setError(problem);
      return;
    }
    if (duplicate && !separate) {
      setError("Confirm this is a separate transaction, or keep it left out.");
      return;
    }
    void finish(includeReviewedTransaction(draft, duplicate && separate));
  }
  const categoryChoices = sortCategoriesForTransactionSelect(
    filterCategoriesForTransactionSelect(categories, {
      showArchivedCategories: archived,
      includeCategoryId:
        picker !== null ? draft.splits[picker]?.categoryId : undefined,
    }),
  ).filter((category) =>
    category.name
      .toLocaleLowerCase()
      .includes(categorySearch.trim().toLocaleLowerCase()),
  );
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent
        className="nl-mobile-transaction-dialog translate-x-0 translate-y-0"
        showCloseButton={false}
      >
        <DialogHeader className="nl-mobile-review-header">
          <div>
            <p>
              Transaction {position} of {total}
            </p>
            <DialogTitle>Review transaction</DialogTitle>
          </div>
          <button
            className="nl-mobile-icon-action"
            aria-label="Close transaction review"
            disabled={saving}
            onClick={close}
          >
            <X size={21} />
          </button>
          <DialogDescription className="sr-only">
            Check the envelope and details, then include or leave out this
            transaction.
          </DialogDescription>
        </DialogHeader>
        <div
          key={transaction.id}
          className="nl-mobile-review-body"
          role="region"
          aria-label="Transaction details"
          tabIndex={0}
        >
          <fieldset disabled={saving}>
            <div className="nl-mobile-transaction-heading">
              <p>
                {formatReviewDate(draft.date)} · {accountName}
              </p>
              <h2>{draft.merchant || draft.description}</h2>
              <TransactionFlowAmount
                amount={draft.amount}
                transactionType={draft.transaction_type}
                align="start"
              />
              <p className="nl-mobile-full-description">{draft.description}</p>
            </div>
            {duplicate && (
              <div className="nl-notice">
                <strong>
                  {transaction.duplicateType === "within-file"
                    ? "This may repeat another row in this file."
                    : "This matches a transaction already imported."}
                </strong>
                <p>It is left out by default to avoid counting it twice.</p>
                <label className="nl-mobile-switch">
                  <OptionToggle
                    checked={separate}
                    onCheckedChange={(value) => {
                      setSeparate(value);
                      setDirty(true);
                    }}
                  />
                  This is a separate transaction
                </label>
                {separate && (
                  <p>This will add another transaction to your budget.</p>
                )}
              </div>
            )}
            <CategorySuggestionPanel
              reviewed={transaction.categoryReview?.state === "reviewed"}
              suggestion={sameAccount ? suggestion : undefined}
              onAI={dirty ? undefined : onAI}
              aiBusy={aiBusy}
              onPreference={dirty ? undefined : onPreference}
              busy={saving}
              onChoose={(candidate) => {
                const next = {
                  ...draft,
                  splits: [
                    {
                      categoryId: candidate.categoryId,
                      categoryName: candidate.categoryName,
                      amount: draft.amount,
                    },
                  ],
                };
                if (duplicate || dirty) change({ splits: next.splits });
                else void finish(includeReviewedTransaction(next));
              }}
            />
            <section
              className="nl-mobile-envelope-choice"
              aria-label="Transaction envelopes"
            >
              <div className="nl-mobile-section-heading">
                <h3>
                  {draft.splits.length > 1
                    ? "Split between envelopes"
                    : "Which envelope?"}
                </h3>
                <button
                  type="button"
                  onClick={() =>
                    change({
                      splits: [
                        ...draft.splits,
                        {
                          categoryId: 0,
                          categoryName: "",
                          amount: Math.max(0, remaining),
                        },
                      ],
                    })
                  }
                >
                  <Plus size={15} />
                  Split
                </button>
              </div>
              {draft.splits.map((split, index) => (
                <div className="nl-mobile-split" key={index}>
                  <button
                    className="nl-mobile-category-button"
                    aria-label={`Choose envelope${draft.splits.length > 1 ? ` for split ${index + 1}` : ""}`}
                    aria-expanded={picker === index}
                    onClick={() => {
                      setPicker(picker === index ? null : index);
                      setCategorySearch("");
                    }}
                  >
                    <span>
                      {split.categoryName || "Choose an envelope"}
                      {split.isAICategorized && (
                        <small>AI suggestion · check before importing</small>
                      )}
                    </span>
                    <ChevronRight size={18} />
                  </button>
                  {picker === index && (
                    <div className="nl-mobile-category-picker">
                      <input
                        aria-label="Search envelopes"
                        placeholder="Search envelopes…"
                        value={categorySearch}
                        onChange={(event) =>
                          setCategorySearch(event.target.value)
                        }
                      />
                      <label className="nl-mobile-switch">
                        <OptionToggle
                          checked={archived}
                          onCheckedChange={setArchived}
                        />
                        Include archived envelopes
                      </label>
                      <div role="group" aria-label="Choose an envelope">
                        {categoryChoices.map((category) => (
                          <button
                            key={category.id}
                            type="button"
                            aria-pressed={category.id === split.categoryId}
                            onClick={() => {
                              splitChange(index, {
                                categoryId: category.id,
                                categoryName: category.name,
                              });
                              setPicker(null);
                            }}
                          >
                            <span>
                              {category.name}
                              {category.is_archived ? " (archived)" : ""}
                            </span>
                            {category.id === split.categoryId && (
                              <Check size={16} />
                            )}
                          </button>
                        ))}
                        {!categoryChoices.length && <p>No matching envelopes.</p>}
                      </div>
                    </div>
                  )}
                  {draft.splits.length > 1 && (
                    <div className="nl-mobile-split-amount">
                      <label>
                        Split {index + 1} amount
                        <input
                          aria-label={`Split ${index + 1} amount`}
                          inputMode="decimal"
                          type="number"
                          min="0"
                          step="0.01"
                          value={split.amount || ""}
                          onChange={(event) =>
                            splitChange(index, {
                              amount: Number(event.target.value),
                            })
                          }
                        />
                      </label>
                      <button
                        className="nl-mobile-icon-action"
                        aria-label={`Remove split ${index + 1}`}
                        onClick={() => {
                          const { tag_ids, splits } = removePart(tagging, index);
                          change({
                            tag_ids,
                            splits:
                              splits.length === 1
                                ? [{ ...splits[0], amount: draft.amount }]
                                : splits,
                          });
                          setPicker(null);
                        }}
                      >
                        <Trash2 size={18} />
                      </button>
                    </div>
                  )}
                  {tagsEnabled && draft.splits.length > 1 && (
                    <TagSelector
                      compact
                      list={tagList}
                      label={`Tags for split ${index + 1}`}
                      placeholder="Tag this split"
                      selectedTagIds={split.tag_ids ?? []}
                      onChange={(ids) => change(tagPart(tagging, index, ids))}
                    />
                  )}
                </div>
              ))}
              {draft.splits.length > 1 && (
                <p className={remaining !== 0 ? "nl-negative" : "nl-accent"}>
                  {remaining === 0
                    ? "The split amounts match the total."
                    : `${formatCurrency(Math.abs(remaining))} ${remaining > 0 ? "left to assign" : "over the transaction total"}`}
                </p>
              )}
            </section>
            <details className="nl-mobile-edit-details">
              <summary>
                Edit transaction details <SlidersHorizontal size={16} />
              </summary>
              <div className="nl-form">
                <label>
                  Merchant
                  <input
                    value={draft.merchant}
                    onChange={(event) => change({ merchant: event.target.value })}
                  />
                </label>
                <label>
                  Bank description
                  <textarea
                    rows={3}
                    value={draft.description}
                    onChange={(event) =>
                      change({ description: event.target.value })
                    }
                  />
                </label>
                <div className="nl-mobile-field-pair">
                  <label>
                    Date
                    <input
                      type="date"
                      value={draft.date}
                      onChange={(event) => change({ date: event.target.value })}
                    />
                  </label>
                  <label>
                    Amount
                    <input
                      type="number"
                      inputMode="decimal"
                      min="0.01"
                      step="0.01"
                      value={draft.amount || ""}
                      onChange={(event) => {
                        const amount = Number(event.target.value);
                        change({
                          amount,
                          splits:
                            edits.splits.length === 1
                              ? [{ ...edits.splits[0], amount }]
                              : edits.splits,
                        });
                      }}
                    />
                  </label>
                </div>
                <label>
                  Type
                  <NativeSelect
                    value={draft.transaction_type}
                    onChange={(event) =>
                      change({
                        transaction_type: event.target.value as
                          | "income"
                          | "expense",
                      })
                    }
                  >
                    <option value="expense">Money out</option>
                    <option value="income">Money in / refund</option>
                  </NativeSelect>
                </label>
                <label>
                  Account or card
                  <NativeSelect
                    value={accountValue}
                    onChange={(event) => {
                      const [type, id] = event.target.value.split("-");
                      change({
                        account_id: type === "account" ? Number(id) : null,
                        credit_card_id: type === "card" ? Number(id) : null,
                      });
                    }}
                  >
                    <option value="none">No account assigned</option>
                    <optgroup label="Accounts">
                      {accounts.map((account) => (
                        <option key={account.id} value={`account-${account.id}`}>
                          {account.name}
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label="Credit cards">
                      {cards.map((card) => (
                        <option key={card.id} value={`card-${card.id}`}>
                          {card.name}
                        </option>
                      ))}
                    </optgroup>
                  </NativeSelect>
                </label>
                <label className="nl-mobile-switch">
                  <OptionToggle
                    checked={!!draft.is_historical}
                    onCheckedChange={(value) => change({ is_historical: value })}
                  />
                  Historical transaction
                </label>
                <small>
                  Historical transactions appear in reports without changing
                  current envelope balances.
                </small>
                {tagsEnabled && (
                  <TagSelector
                    selectedTagIds={draft.tag_ids ?? []}
                    onChange={(ids) => change(tagWhole(tagging, ids))}
                    list={tagList}
                    label={
                      draft.splits.length > 1
                        ? "Tags for the whole transaction"
                        : "Tags"
                    }
                    transactionDescription={draft.description}
                    categoryIds={draft.splits
                      .map((split) => split.categoryId)
                      .filter(Boolean)}
                  />
                )}
              </div>
            </details>
            {draft.is_historical && (
              <p className="nl-footnote">
                Historical · won’t change your current envelope balances.
              </p>
            )}
          </fieldset>
        </div>
        <div className="nl-mobile-review-footer">
          {error && (
            <p className="nl-error" role="alert" ref={revealPopupFeedback}>
              {error}
            </p>
          )}
          {discarding ? (
            <div className="nl-mobile-discard" role="alert" ref={revealPopupFeedback}>
              <p>Discard your changes to this transaction?</p>
              <div>
                <button
                  className="nl-secondary"
                  autoFocus
                  onClick={() => setDiscarding(false)}
                >
                  Keep editing
                </button>
                <button className="nl-secondary" onClick={onClose}>
                  Discard changes
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="nl-mobile-review-navigation">
                <button
                  aria-label="Previous transaction"
                  disabled={position === 1 || dirty || saving}
                  onClick={() => onMove(-1)}
                >
                  <ArrowLeft size={17} />
                  Previous
                </button>
                <span>
                  {position} / {total}
                </span>
                <button
                  aria-label="Next transaction"
                  disabled={position === total || dirty || saving}
                  onClick={() => onMove(1)}
                >
                  Next
                  <ArrowRight size={17} />
                </button>
              </div>
              {dirty && (
                <p className="nl-mobile-edit-hint">
                  Apply your changes below, or close to discard them.
                </p>
              )}
              <div className="nl-mobile-review-decisions">
                <button
                  className="nl-secondary"
                  disabled={saving}
                  onClick={() =>
                    finish({
                      ...draft,
                      splits: draft.splits.filter(
                        (split) => split.categoryId > 0,
                      ),
                      status: "excluded",
                      reviewSkipped: true,
                    })
                  }
                >
                  {duplicate ? "Keep left out" : "Leave out"}
                  {position < total ? " & next" : ""}
                </button>
                <button
                  className="nl-primary"
                  aria-busy={saving}
                  disabled={saving || (duplicate && !separate)}
                  onClick={include}
                >
                  {saving
                    ? "Saving…"
                    : ready
                      ? position === total
                        ? "Ready · done"
                        : "Ready & next"
                      : position === total
                        ? "Mark ready"
                        : "Mark ready & next"}
                  <Check size={16} />
                </button>
              </div>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
