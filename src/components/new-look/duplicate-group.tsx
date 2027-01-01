"use client";
import { useId, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import {
  mergeImpact,
  mergedDetails,
  type DuplicateGroup,
  type GroupEntry,
  type GroupMerge,
} from "@/lib/duplicate-groups";
import { parseLocalDate } from "@/lib/date-utils";
import { money } from "@/lib/new-look";
import type { Category } from "@/lib/types";
import { BudgetEffect } from "./budget-effect";
import { MergeEntryForm } from "./duplicate-merge-editor";

export type Decision =
  | { action: "keep" }
  | { action: "merge"; keep: number; separate: number[]; details: GroupMerge };

/** The same entries, whatever happened to them since. */
export const groupId = (group: DuplicateGroup) =>
  group.entries.map((e) => e.id).join("-");
const day = (date: string) =>
  parseLocalDate(date)?.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }) ?? date;
const accountOf = (entry: GroupEntry) =>
  entry.hasAccount ? entry.account : "No account";
const merchantOf = (entry: GroupEntry) =>
  entry.hasMerchant && entry.merchant ? entry.merchant : entry.description;
/** "Nov 25" or "Nov 25 to Nov 27" */
const dates = (entries: GroupEntry[]) => {
  const [first, last] = [entries[0].date, entries[entries.length - 1].date];
  return first === last ? day(first) : `${day(first)} to ${day(last)}`;
};
function cameFrom(entry: GroupEntry) {
  if (!entry.imported) return "Typed in";
  const files = entry.sources.filter(
    (source) => !/^(automatic import|history:)/i.test(source),
  );
  return files.length ? `Imported from ${files.join(", ")}` : "Imported";
}

export function DuplicateGroupCard({
  group,
  categories,
  open,
  disabled,
  deciding,
  problem,
  onToggle,
  onDecide,
  onOpenRecord,
}: {
  group: DuplicateGroup;
  categories: Category[];
  open: boolean;
  disabled: boolean;
  /** This group's decision is being saved. */
  deciding: Decision["action"] | null;
  /** Why the last decision didn't save, and what to do about it. */
  problem?: ReactNode;
  onToggle: () => void;
  onDecide: (decision: Decision) => void;
  onOpenRecord: (id: number) => void;
}) {
  const body = useId();
  const kept = group.entries.find((e) => e.id === group.keep)!;
  const count = group.entries.length;
  const keepAll = count === 2 ? "Keep both" : `Keep all ${count}`;
  const places = [...new Set(group.entries.map(accountOf))];
  return (
    <li className="nl-dupe-group" data-open={open}>
      <div className="nl-dupe-summary">
        <button
          type="button"
          className="nl-dupe-toggle"
          id={`dupe-${groupId(group)}`}
          aria-expanded={open}
          aria-controls={body}
          onClick={onToggle}
        >
          <ChevronDown size={17} aria-hidden="true" />
          <span>
            <strong>{merchantOf(kept)}</strong>
            <small>
              {count} entries · {dates(group.entries)} · {places.join(", ")}
            </small>
            {!open && <small>{group.reasons[0]}</small>}
          </span>
          <b className={kept.transaction_type === "income" ? "nl-accent" : ""}>
            {kept.transaction_type === "income" ? "+" : "−"}
            {money(kept.total_amount)}
          </b>
        </button>
        {!open && group.likelihood !== "likely" && (
          <button
            type="button"
            className="nl-secondary"
            disabled={disabled}
            aria-label={`${keepAll} ${merchantOf(kept)} entries`}
            onClick={() => onDecide({ action: "keep" })}
          >
            {deciding === "keep" ? "Saving…" : keepAll}
          </button>
        )}
      </div>
      {open && (
        <div id={body} className="nl-dupe-body">
          <GroupDecision
            key={group.key}
            group={group}
            categories={categories}
            disabled={disabled}
            deciding={deciding}
            keepAll={keepAll}
            onDecide={onDecide}
            onOpenRecord={onOpenRecord}
          />
        </div>
      )}
      {problem && (
        <div className="nl-notice nl-dupe-problem" role="alert">
          {problem}
        </div>
      )}
    </li>
  );
}

function GroupDecision({
  group,
  categories,
  disabled,
  deciding,
  keepAll,
  onDecide,
  onOpenRecord,
}: {
  group: DuplicateGroup;
  categories: Category[];
  disabled: boolean;
  deciding: Decision["action"] | null;
  keepAll: string;
  onDecide: (decision: Decision) => void;
  onOpenRecord: (id: number) => void;
}) {
  const name = useId();
  const [keep, setKeep] = useState(group.keep);
  const [separate, setSeparate] = useState<number[]>([]);
  const [editing, setEditing] = useState(false);
  const [asking, setAsking] = useState(false);
  const merged = group.entries.filter((e) => !separate.includes(e.id));
  const details = mergedDetails(merged, keep);
  const likely = group.likelihood === "likely";
  const extra = merged.length - 1;
  const fixed = disabled || editing;
  const decide = (chosen: GroupMerge) =>
    onDecide({ action: "merge", keep, separate, details: chosen });
  const effect = (chosen: GroupMerge) => (
    <BudgetEffect impact={mergeImpact(merged, chosen, categories)}>
      <p>
        {extra === 1 ? "One entry is" : `${extra} entries are`} removed, and that
        can’t be undone. Bank and card balances stay the same.
      </p>
    </BudgetEffect>
  );
  const entry = (id: number) => group.entries.find((e) => e.id === id)!;
  const tags = [...new Set(merged.flatMap((e) => e.tags))];
  return (
    <>
      <ul className="nl-dupe-reasons" aria-label="Why these were suggested">
        {group.reasons.map((reason) => (
          <li key={reason}>{reason}</li>
        ))}
      </ul>
      <fieldset className="nl-dupe-choices">
        <legend className="sr-only">Which entry do you want to keep?</legend>
        {group.entries.map((e, i) => {
          const apart = separate.includes(e.id);
          const kept = e.id === keep;
          return (
            <div
              key={e.id}
              className="nl-dupe-entry"
              data-selected={kept}
              data-apart={apart}
            >
              <label className="nl-dupe-choice">
                <input
                  type="radio"
                  name={name}
                  checked={kept}
                  disabled={fixed || apart}
                  onChange={() => setKeep(e.id)}
                />
                <span>
                  {kept ? "Keep this one" : apart ? "Separate" : "Extra copy"}
                </span>
                <small>Entry {i + 1}</small>
              </label>
              <strong>{e.description}</strong>
              <dl>
                <div>
                  <dt>Date</dt>
                  <dd>
                    {day(e.date)}
                    {e.pending && " · pending"}
                  </dd>
                </div>
                <div>
                  <dt>Account</dt>
                  <dd data-missing={!e.hasAccount}>{accountOf(e)}</dd>
                </div>
                <div>
                  <dt>Envelope</dt>
                  <dd data-missing={!e.envelopes.length}>
                    {e.envelopes.join(", ") || "No envelope"}
                  </dd>
                </div>
                {e.tags.length > 0 && (
                  <div>
                    <dt>Tags</dt>
                    <dd>{e.tags.join(", ")}</dd>
                  </div>
                )}
                <div>
                  <dt>Source</dt>
                  <dd>{cameFrom(e)}</dd>
                </div>
                {e.is_historical && (
                  <div>
                    <dt>Budget</dt>
                    <dd>Historical, reports only</dd>
                  </div>
                )}
              </dl>
              <div className="nl-dupe-entry-actions">
                <button type="button" onClick={() => onOpenRecord(e.id)}>
                  Open full record
                </button>
                {group.entries.length > 2 && !kept && (
                  <label>
                    <input
                      type="checkbox"
                      checked={apart}
                      // One copy has to be left to merge.
                      disabled={fixed || (!apart && merged.length === 2)}
                      onChange={() =>
                        setSeparate(
                          apart
                            ? separate.filter((id) => id !== e.id)
                            : [...separate, e.id],
                        )
                      }
                    />
                    This one is separate
                  </label>
                )}
              </div>
            </div>
          );
        })}
      </fieldset>
      {editing ? (
        <MergeEntryForm
          key={`${keep}:${separate.join()}`}
          entries={merged}
          base={entry(keep)}
          start={details}
          availableCategories={categories}
          disabled={disabled}
          effect={effect}
          onCancel={() => setEditing(false)}
          onSave={decide}
        />
      ) : (
        <>
          {(likely || asking) && (
            <section className="nl-dupe-result" aria-label="After merging">
              <h3>After merging</h3>
              <p>
                One {money(entry(keep).total_amount)}{" "}
                {entry(keep).transaction_type === "income"
                  ? "deposit"
                  : "expense"}
                : <strong>{details.description}</strong>, {day(details.date)},{" "}
                {accountOf(entry(details.accountEntry))}.{" "}
                {details.splits.length
                  ? `In ${[
                      ...new Set(
                        details.splits.map(
                          (s) =>
                            categories.find((c) => c.id === s.category_id)
                              ?.name ?? "its envelope",
                        ),
                      ),
                    ].join(" and ")}.`
                  : "No envelope."}
                {tags.length > 0 && ` Tagged ${tags.join(", ")}.`}
                {merged.some((e) => e.imported) &&
                  " It keeps every import link, so the next import won’t add it again."}
              </p>
              {effect(details)}
            </section>
          )}
          <div className="nl-dupe-actions">
            {asking ? (
              <>
                <button
                  type="button"
                  className="nl-primary"
                  autoFocus
                  disabled={disabled}
                  onClick={() => decide(details)}
                >
                  {deciding === "merge" ? "Merging…" : "Yes, merge them"}
                </button>
                <button
                  type="button"
                  className="nl-secondary"
                  disabled={disabled}
                  onClick={() => setEditing(true)}
                >
                  Change details first
                </button>
                <button
                  type="button"
                  className="nl-secondary"
                  disabled={disabled}
                  onClick={() => setAsking(false)}
                >
                  Back
                </button>
              </>
            ) : likely ? (
              <>
                <button
                  type="button"
                  className="nl-primary"
                  disabled={disabled}
                  onClick={() => decide(details)}
                >
                  {deciding === "merge"
                    ? "Merging…"
                    : `Merge ${merged.length} into one`}
                </button>
                <button
                  type="button"
                  className="nl-secondary"
                  disabled={disabled}
                  onClick={() => setEditing(true)}
                >
                  Change details first
                </button>
                <button
                  type="button"
                  className="nl-secondary"
                  disabled={disabled}
                  onClick={() => onDecide({ action: "keep" })}
                >
                  {deciding === "keep" ? "Saving…" : keepAll}
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="nl-primary"
                  disabled={disabled}
                  onClick={() => onDecide({ action: "keep" })}
                >
                  {deciding === "keep" ? "Saving…" : keepAll}
                </button>
                <button
                  type="button"
                  className="nl-secondary"
                  disabled={disabled}
                  onClick={() => setAsking(true)}
                >
                  Merge {merged.length} into one…
                </button>
              </>
            )}
          </div>
        </>
      )}
    </>
  );
}
