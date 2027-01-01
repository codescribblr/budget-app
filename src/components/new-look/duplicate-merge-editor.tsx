"use client";
import { useState, type ReactNode } from "react";
import {
  splitsWithEveryTag,
  type ReviewEntry,
} from "@/lib/duplicate-review";
import type { GroupMerge } from "@/lib/duplicate-groups";
import { money } from "@/lib/new-look";
import { NativeSelect } from "./native-select";

/** Choose what the one that stays says, from any of the copies or by hand. */
export function MergeEntryForm({
  entries,
  base,
  start,
  disabled,
  onCancel,
  onSave,
  availableCategories,
  effect,
  queued = false,
}: {
  entries: ReviewEntry[];
  base: ReviewEntry;
  /** What's filled in at first. Without it, what the base entry says. */
  start?: GroupMerge;
  disabled: boolean;
  onCancel: () => void;
  onSave: (details: GroupMerge) => void;
  availableCategories: { id: number; name: string; is_archived?: boolean }[];
  /** What the choices do to the budget. */
  effect?: (details: GroupMerge) => ReactNode;
  queued?: boolean;
}) {
  const entryLabel = (i: number) =>
    queued ? (i === 0 ? "saved" : "queued") : "entry " + (i + 1);
  const [description, setDescription] = useState(
    start?.description ?? base.description,
  );
  const [date, setDate] = useState(start?.date ?? base.date);
  const [historical, setHistorical] = useState(
    start?.is_historical ?? base.is_historical,
  );
  const [merchant, setMerchant] = useState(start?.merchantEntry ?? base.id);
  const [account, setAccount] = useState(start?.accountEntry ?? base.id);
  const asRows = (splits: GroupMerge["splits"]) =>
    splits.map((s) => ({ ...s, amount: String(s.amount) }));
  const copySplits = (entry: ReviewEntry) =>
    asRows(splitsWithEveryTag(entry, entries));
  const [rows, setRows] = useState(() =>
    start ? asRows(start.splits) : copySplits(base),
  );
  const differ = (key: "description" | "date" | "account" | "merchant") =>
    new Set(entries.map((e) => e[key])).size > 1;
  const categories = new Map<number, string>();
  for (const e of entries)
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
  const details: GroupMerge = {
    description: description.trim(),
    date,
    is_historical: historical,
    merchantEntry: merchant,
    accountEntry: account,
    splits,
  };
  return (
    <form
      className="nl-dupe-confirm nl-merge-editor"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid && !disabled) onSave(details);
      }}
    >
      <fieldset disabled={disabled}>
        <legend>
          {queued ? "Customize merged transaction" : "Change the details"}
        </legend>
        {queued && (
          <p>
            Start with the saved transaction. Choose details from either copy or
            type a correction.
          </p>
        )}
        <label>
          Description
          <input
            required
            maxLength={10000}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </label>
        {differ("description") && (
          <div className="nl-dupe-actions">
            {entries.map((e, i) => (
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
        {differ("date") && (
          <div className="nl-dupe-actions">
            {[...new Set(entries.map((e) => e.date))].map((value) => (
              <button
                className="nl-secondary"
                key={value}
                type="button"
                onClick={() => setDate(value)}
              >
                Use {value}
              </button>
            ))}
          </div>
        )}
        {!queued && differ("account") && (
          <label>
            Account or card
            <NativeSelect
              className="nl-select"
              aria-label="Account or card"
              value={account}
              onChange={(e) => setAccount(Number(e.target.value))}
            >
              {entries.map((e, i) => (
                <option value={e.id} key={e.id}>
                  {e.account === "Unassigned" ? "No account" : e.account} (entry{" "}
                  {i + 1})
                </option>
              ))}
            </NativeSelect>
          </label>
        )}
        {!queued && differ("merchant") && (
          <label>
            Merchant
            <NativeSelect
              className="nl-select"
              aria-label="Merchant"
              value={merchant}
              onChange={(e) => setMerchant(Number(e.target.value))}
            >
              {entries.map((e, i) => (
                <option value={e.id} key={e.id}>
                  {e.merchant ?? "No assigned merchant"} (entry {i + 1})
                </option>
              ))}
            </NativeSelect>
          </label>
        )}
        {(queued || entries.some((e) => e.is_historical)) && (
          <label>
            <span>
              <input
                type="checkbox"
                checked={historical}
                onChange={(e) => setHistorical(e.target.checked)}
              />{" "}
              Historical, so it’s in reports but doesn’t change envelopes
            </span>
          </label>
        )}
        <h3>Envelopes</h3>
        <div className="nl-dupe-actions">
          {entries.map((e, i) => (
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
        {queued ? (
          <p>
            Save one {money(base.total_amount)} {base.transaction_type} in{" "}
            {base.account}. Both entries’ tags and import links will be kept. The
            queued copy will leave the batch.
          </p>
        ) : (
          valid && effect?.(details)
        )}
        <div className="nl-dupe-actions">
          <button className="nl-primary" disabled={!valid} type="submit">
            {queued ? "Save merged transaction" : "Merge with these details"}
          </button>
          <button className="nl-secondary" type="button" onClick={onCancel}>
            {queued ? "Cancel" : "Back"}
          </button>
        </div>
      </fieldset>
    </form>
  );
}
