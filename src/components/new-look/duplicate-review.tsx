"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight, RefreshCw } from "lucide-react";
import type {
  MergeDetails,
  DuplicatePair,
  DuplicateScan,
  ReviewEntry,
} from "@/lib/duplicate-review";
import { BudgetRequestError, budgetRequest } from "@/lib/budget-request";
import { money } from "@/lib/new-look";
import { DataBoundary, useBudget } from "./budget-context";
import { PageHeading, ReadOnlyNotice } from "./common";
import { SkeletonRows } from "./skeleton-sections";
import { useMoneyCommand } from "./use-money-command";
import { useResourceVersion } from "./use-resource-version";
import { DuplicateMergeEditor } from "./duplicate-merge-editor";
import "./duplicate-review.css";

const api = "/api/transactions/duplicate-review";
const day = (t: ReviewEntry) =>
  new Date(t.date + "T12:00:00Z").toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
const pairKey = (p: DuplicatePair) =>
  p.entries.map((t) => t.id + "-" + t.revision).join("/");
export default function DuplicateReview() {
  const { data } = useBudget();
  return (
    <DataBoundary>
      {data && (
        <Finder
          key={data.userId + ":" + data.identity.activeAccountId}
          budgetId={data.identity.activeAccountId}
        />
      )}
    </DataBoundary>
  );
}
function Finder({ budgetId }: { budgetId: number }) {
  const { canEdit } = useBudget();
  const [scan, setScan] = useState<DuplicateScan | null>(null);
  const [index, setIndex] = useState(0);
  const [scanning, setScanning] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [saveError, setSaveError] = useState("");
  const [saving, setSaving] = useState(false);
  const [stale, setStale] = useState(false);
  const { run, retry, uncertain } = useMoneyCommand(budgetId);
  const version = useResourceVersion("transactions");
  const generation = useRef(0);
  const scanNow = useCallback(async () => {
    const n = ++generation.current;
    setScanning(true);
    try {
      const result = await budgetRequest<DuplicateScan>(
        api + "?budgetId=" + budgetId,
      );
      if (generation.current === n) {
        setScan(result);
        setStale(false);
        setError("");
      }
    } catch (e) {
      if (generation.current === n)
        setError(
          e instanceof Error ? e.message : "Could not scan your transactions.",
        );
    } finally {
      if (generation.current === n) setScanning(false);
    }
  }, [budgetId]);
  useEffect(() => {
    if (!saving && !uncertain) void scanNow();
    return () => {
      generation.current++;
    };
  }, [scanNow, version, saving, uncertain]);
  const position = Math.min(index, (scan?.pairs.length ?? 1) - 1);
  const pair = scan?.pairs[position];
  async function resolve(
    action: "both" | "remove" | "merge",
    keepId: number,
    details?: MergeDetails,
  ) {
    if (!pair || saving) return;
    const keep = pair.entries.find((t) => t.id === keepId)!;
    const other = pair.entries.find((t) => t.id !== keepId)!;
    setSaving(true);
    setNotice("");
    setSaveError("");
    try {
      const result = uncertain
        ? await retry<{ action: string; description?: string; date?: string }>()
        : await run<{ action: string; description?: string; date?: string }>(
            api,
            {
              action,
              details,
              keep: { id: keep.id, revision: keep.revision },
              other: { id: other.id, revision: other.revision },
            },
          );
      setNotice(
        result.action === "both"
          ? "Both entries kept. This pair has been reviewed."
          : result.action === "merge"
            ? `Merged transaction saved: ${result.description} · ${result.date}.`
            : "Duplicate removed. The kept entry retains both import histories.",
      );
      setScan(
        (previous) =>
          previous && {
            ...previous,
            scanned: previous.scanned - (result.action === "both" ? 0 : 1),
            pairs: previous.pairs.filter((p) => pairKey(p) !== pairKey(pair)),
          },
      );
    } catch (e) {
      if (e instanceof BudgetRequestError && e.status === 409) setStale(true);
      setSaveError(
        e instanceof Error ? e.message : "Could not save this decision.",
      );
    } finally {
      setSaving(false);
    }
  }
  const locked = saving || uncertain;
  return (
    <>
      <Link className="nl-duplicate-back" href="/new/transactions">
        ← Transactions
      </Link>
      <PageHeading
        eyebrow="Transactions"
        title="Find duplicates"
        description="Compare entries that may represent the same purchase or deposit."
      >
        <button
          className="nl-secondary"
          disabled={locked || scanning}
          onClick={() => void scanNow()}
        >
          <RefreshCw size={15} />
          {scanning ? "Scanning…" : "Scan again"}
        </button>
      </PageHeading>
      <ReadOnlyNotice />
      {notice && (
        <p role="status" className="nl-notice">
          {notice}
        </p>
      )}
      {(error || saveError) && (
        <div className="nl-notice" role="alert">
          {saveError || error}{" "}
          {uncertain ? (
            <button
              className="nl-secondary"
              disabled={saving}
              onClick={() => pair && void resolve("both", pair.entries[0].id)}
            >
              Retry decision
            </button>
          ) : (
            <button
              className="nl-secondary"
              disabled={saving || scanning}
              onClick={() => {
                setSaveError("");
                void scanNow();
              }}
            >
              Retry scan
            </button>
          )}
        </div>
      )}
      {!scan && !error && (
        <section className="nl-panel">
          <SkeletonRows
            kind="transactions"
            count={2}
            label="Scanning for duplicate transactions"
          />
        </section>
      )}
      {scan && (
        <section
          className="nl-panel nl-dupe-panel"
          aria-label="Duplicate review"
        >
          {pair ? (
            <>
              <header className="nl-dupe-header">
                <div>
                  <p className="nl-eyebrow">{pair.strength}</p>
                  <h2>
                    {money(pair.entries[0].total_amount)}{" "}
                    {pair.entries[0].transaction_type === "income"
                      ? "deposit"
                      : "expense"}{" "}
                    · {pair.entries[0].account}
                  </h2>
                </div>
                <div className="nl-dupe-nav">
                  <button
                    aria-label="Previous pair"
                    disabled={locked || position === 0}
                    onClick={() => setIndex(position - 1)}
                  >
                    <ChevronLeft size={18} />
                  </button>
                  <span>
                    Pair {position + 1} of {scan.pairs.length}
                  </span>
                  <button
                    aria-label="Next pair"
                    disabled={locked || position + 1 >= scan.pairs.length}
                    onClick={() => setIndex(position + 1)}
                  >
                    <ChevronRight size={18} />
                  </button>
                </div>
              </header>
              <p>{pair.reason}</p>
              <PairDecision
                key={pairKey(pair)}
                pair={pair}
                disabled={!canEdit || locked || stale}
                saving={saving}
                onResolve={resolve}
              />
            </>
          ) : (
            <>
              <h2>
                {scanning
                  ? "Checking for more matches…"
                  : "No duplicate pairs to review"}
              </h2>
              <p>
                {scanning
                  ? "Looking for any remaining pairs."
                  : `Checked ${scan.scanned.toLocaleString()} transactions. You can scan again after your next import.`}
              </p>
            </>
          )}
        </section>
      )}
      <details className="nl-panel nl-dupe-help">
        <summary>How matches are found</summary>
        <p>
          Entries must have the same account or card, exact amount, and
          direction. A bank reference, matching description, or authorization
          detail connects the two entries. A pending charge can settle up to
          five calendar days later.
        </p>
        <p>
          The finder skips entries with no assigned account, opposite sides of a
          transfer, and uncertain repeats. Keeping both remembers your decision
          for future scans.
        </p>
        {!!scan?.unassigned && (
          <p>
            {scan.unassigned}{" "}
            {scan.unassigned === 1 ? "entry needs" : "entries need"} an account
            assignment before comparison.
          </p>
        )}
      </details>
    </>
  );
}
function PairDecision({
  pair,
  disabled,
  saving,
  onResolve,
}: {
  pair: DuplicatePair;
  disabled: boolean;
  saving: boolean;
  onResolve: (
    action: "remove" | "both" | "merge",
    keepId: number,
    details?: MergeDetails,
  ) => Promise<void>;
}) {
  const [selected, choose] = useState<number | null>(pair.suggestedId);
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const keep = pair.entries.find((t) => t.id === selected);
  const other = pair.entries.find((t) => t.id !== selected)!;
  return (
    <>
      <fieldset
        className="nl-dupe-choices"
        disabled={disabled || confirm || editing}
      >
        <legend>Which entry would you keep?</legend>
        <div>
          {pair.entries.map((entry, i) => (
            <label key={entry.id} data-selected={entry.id === selected}>
              <span className="nl-dupe-choice">
                <input
                  type="radio"
                  name="keep-entry"
                  checked={entry.id === selected}
                  onChange={() => choose(entry.id)}
                />
                Keep entry {i + 1}
              </span>
              <strong>{entry.description}</strong>
              <span>{day(entry)}</span>
              <dl>
                <dt>Envelopes</dt>
                <dd>{entry.envelopes.join(", ") || "Unassigned"}</dd>
                <dt>Budget impact</dt>
                <dd>
                  {entry.is_historical ? "Historical" : "Included in budget"}
                </dd>
                {entry.tags.length > 0 && (
                  <>
                    <dt>Tags</dt>
                    <dd>{entry.tags.join(", ")}</dd>
                  </>
                )}
                <dt>Source</dt>
                <dd>{entry.sources.join(", ") || "No linked import"}</dd>
                <dt>Added</dt>
                <dd>
                  {new Date(entry.created_at).toLocaleString("en-US", {
                    dateStyle: "medium",
                    timeStyle: "short",
                  })}
                </dd>
              </dl>
              {pair.suggestedId === entry.id && (
                <small>Suggested · appears to be the settled entry</small>
              )}
            </label>
          ))}
        </div>
      </fieldset>
      {editing && keep ? (
        <DuplicateMergeEditor
          pair={pair}
          base={keep}
          disabled={disabled}
          onCancel={() => setEditing(false)}
          onSave={(details) => void onResolve("merge", keep.id, details)}
        />
      ) : confirm && keep ? (
        <div
          className="nl-dupe-confirm"
          role="group"
          aria-label="Confirm duplicate removal"
        >
          <h3>Remove entry {pair.entries.indexOf(other) + 1}?</h3>
          <p>
            Keep “{keep.description}” from {day(keep)} with its date and
            envelopes. The other entry’s tags and import links will move to it.{" "}
            {other.is_historical
              ? "The removed entry is historical."
              : "Any envelope changes from the removed entry will be reversed."}
          </p>
          <div className="nl-dupe-actions">
            <button
              className="nl-primary"
              disabled={disabled}
              onClick={() => void onResolve("remove", keep.id)}
            >
              {saving ? "Saving…" : "Confirm removal"}
            </button>
            <button
              className="nl-secondary"
              disabled={disabled}
              onClick={() => setConfirm(false)}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div className="nl-dupe-actions">
          <button
            className="nl-primary"
            disabled={disabled || !keep}
            onClick={() => setConfirm(true)}
          >
            Remove duplicate…
          </button>
          <button
            className="nl-secondary"
            disabled={disabled}
            onClick={() => {
              choose(selected ?? pair.entries[0].id);
              setEditing(true);
            }}
          >
            Customize merge…
          </button>
          <button
            className="nl-secondary"
            disabled={disabled}
            onClick={() => void onResolve("both", pair.entries[0].id)}
          >
            {saving ? "Saving…" : "Keep both"}
          </button>
        </div>
      )}
    </>
  );
}
