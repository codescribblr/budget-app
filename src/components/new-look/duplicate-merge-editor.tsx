"use client";
import { useState } from "react";
import {
  splitsWithBothTags,
  type DuplicatePair,
  type MergeDetails,
  type ReviewEntry,
} from "@/lib/duplicate-review";
import { money } from "@/lib/new-look";
import { NativeSelect } from "./native-select";
import { useBudget } from "./budget-context";

type MergeProps = {
  pair: DuplicatePair;
  base: ReviewEntry;
  disabled: boolean;
  onCancel: () => void;
  onSave: (details: MergeDetails) => void;
};
export function DuplicateMergeEditor(props: MergeProps) {
  const { data } = useBudget();
  return (
    <MergeEntryForm {...props} availableCategories={data?.categories ?? []} />
  );
}
export function MergeEntryForm({
  pair,
  base,
  disabled,
  onCancel,
  onSave,
  availableCategories,
  queued = false,
}: MergeProps & {
  availableCategories: { id: number; name: string; is_archived?: boolean }[];
  queued?: boolean;
}) {
  const entryLabel = (i: number) =>
    queued ? (i === 0 ? "saved" : "queued") : "entry " + (i + 1);
  const [description, setDescription] = useState(base.description);
  const [date, setDate] = useState(base.date);
  const [historical, setHistorical] = useState(base.is_historical);
  const [merchant, setMerchant] = useState(base.id);
  const copySplits = (entry: ReviewEntry) =>
    splitsWithBothTags(
      entry,
      pair.entries.find((e) => e !== entry) ?? entry,
    ).map((s) => ({ ...s, amount: String(s.amount) }));
  const [rows, setRows] = useState(() => copySplits(base));
  const categories = new Map<number, string>();
  for (const e of pair.entries)
    for (const s of e.splits ?? []) categories.set(s.category_id, s.name);
  for (const c of availableCategories)
    if (!c.is_archived) categories.set(c.id, c.name);
  const splits = rows.map((r) => ({ ...r, amount: Number(r.amount) }));
  const total = splits.reduce((n, r) => n + Math.round(r.amount * 100), 0);
  const balanced =
    !rows.length || total === Math.round(base.total_amount * 100);
  const valid =
    description.trim() &&
    date &&
    balanced &&
    splits.every((s) => s.category_id > 0 && s.amount > 0);
  return (
    <form
      className="nl-dupe-confirm nl-merge-editor"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid && !disabled)
          onSave({
            description: description.trim(),
            date,
            is_historical: historical,
            merchantEntry: merchant,
            splits,
          });
      }}
    >
      <fieldset disabled={disabled}>
        <legend>Customize merged transaction</legend>
        <p>
          Start with{" "}
          {queued
            ? "the saved transaction"
            : "entry " + (pair.entries.findIndex((e) => e.id === base.id) + 1)}
          . Choose details from either copy or type a correction.
        </p>
        <label>
          Description
          <input
            required
            maxLength={10000}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </label>
        {pair.entries[0].description !== pair.entries[1].description && (
          <div className="nl-dupe-actions">
            {pair.entries.map((e, i) => (
              <button
                className="nl-secondary"
                key={e.id}
                type="button"
                onClick={() => setDescription(e.description)}
              >
                Use {entryLabel(i)} description
              </button>
            ))}
          </div>
        )}
        <label>
          Date
          <input
            required
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </label>
        {pair.entries[0].date !== pair.entries[1].date && (
          <div className="nl-dupe-actions">
            {pair.entries.map((e, i) => (
              <button
                className="nl-secondary"
                key={e.id}
                type="button"
                onClick={() => setDate(e.date)}
              >
                Use {e.date}
              </button>
            ))}
          </div>
        )}
        {!queued && (
          <label>
            Merchant
            <NativeSelect
              className="nl-select"
              aria-label="Merchant"
              value={merchant}
              onChange={(e) => setMerchant(Number(e.target.value))}
            >
              {pair.entries.map((e, i) => (
                <option value={e.id} key={e.id}>
                  Entry {i + 1} · {e.merchant ?? "No assigned merchant"}
                </option>
              ))}
            </NativeSelect>
          </label>
        )}
        <label>
          <span>
            <input
              type="checkbox"
              checked={historical}
              onChange={(e) => setHistorical(e.target.checked)}
            />{" "}
            Historical transaction
          </span>
        </label>
        <h3>Envelopes</h3>
        <div className="nl-dupe-actions">
          {pair.entries.map((e, i) => (
            <button
              type="button"
              className="nl-secondary"
              key={e.id}
              onClick={() => setRows(copySplits(e))}
            >
              Use {entryLabel(i)} envelopes
            </button>
          ))}
        </div>
        {rows.map((r, i) => (
          <div className="nl-merge-split" key={i}>
            <label>
              Envelope {i + 1}
              <NativeSelect
                className="nl-select"
                aria-label={`Envelope ${i + 1}`}
                value={r.category_id}
                required
                onChange={(e) =>
                  setRows(
                    rows.map((v, j) =>
                      i === j
                        ? { ...v, category_id: Number(e.target.value) }
                        : v,
                    ),
                  )
                }
              >
                <option value={0}>Choose envelope</option>
                {[...categories].map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </NativeSelect>
            </label>
            <label>
              Amount
              <input
                type="number"
                required
                min=".01"
                step=".01"
                value={r.amount}
                onChange={(e) =>
                  setRows(
                    rows.map((v, j) =>
                      i === j ? { ...v, amount: e.target.value } : v,
                    ),
                  )
                }
              />
            </label>
            <button
              type="button"
              aria-label={"Remove split " + (i + 1)}
              className="nl-secondary"
              onClick={() => setRows(rows.filter((_, j) => j !== i))}
            >
              Remove
            </button>
          </div>
        ))}
        <button
          type="button"
          className="nl-secondary"
          onClick={() =>
            setRows([
              ...rows,
              {
                category_id: 0,
                amount: Math.max(0, base.total_amount - total / 100).toFixed(2),
                tag_ids: [],
              },
            ])
          }
        >
          Add split
        </button>
        <p aria-live="polite">
          {!rows.length
            ? "No envelope assigned."
            : balanced
              ? "Envelope total matches the transaction."
              : "Split amounts must add up to " +
                money(base.total_amount) +
                "."}
        </p>
        <p>
          Save one {money(base.total_amount)} {base.transaction_type} in{" "}
          {base.account}. Both entries’ tags and import links will be kept.{" "}
          {queued && "The queued copy will leave the batch."}
        </p>
        <div className="nl-dupe-actions">
          <button className="nl-primary" disabled={!valid} type="submit">
            Save merged transaction
          </button>
          <button className="nl-secondary" type="button" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </fieldset>
    </form>
  );
}
