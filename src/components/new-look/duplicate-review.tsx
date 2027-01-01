"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { RefreshCw } from "lucide-react";
import { toast } from "sonner";
import type {
  DuplicateGroup,
  DuplicateScan,
  Likelihood,
} from "@/lib/duplicate-groups";
import { BudgetRequestError, budgetRequest } from "@/lib/budget-request";
import { TRANSACTION_CATEGORIES_API } from "@/lib/transaction-categories";
import type { Category, TransactionWithSplits } from "@/lib/types";
import { DataBoundary, useBudget } from "./budget-context";
import { PageHeading, ReadOnlyNotice } from "./common";
import { DuplicateGroupCard, groupId, type Decision } from "./duplicate-group";
import { SkeletonRows } from "./skeleton-sections";
import { TransactionReviewDetail } from "./transaction-detail";
import { GuardedTransactionEditor } from "./transaction-editor";
import { useMoneyCommand } from "./use-money-command";
import { useResourceVersion } from "./use-resource-version";
import "./duplicate-review.css";

const api = "/api/transactions/duplicate-review";
const PAGE = 10;
const sections: Record<Likelihood, { title: string; about: string }> = {
  likely: {
    title: "Likely duplicates",
    about: "These look like one transaction that’s in your budget more than once.",
  },
  possible: {
    title: "Possible duplicates",
    about:
      "These could be one transaction, or separate ones that look alike. You’ll know best.",
  },
  weak: {
    title: "Same amount only",
    about:
      "Only the amount and date connect these. Most are separate, so check them only if something looks off.",
  },
};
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
  const { data, canEdit, refresh } = useBudget();
  const [scan, setScan] = useState<DuplicateScan | null>(null);
  // Undefined opens the first likely one.
  const [opened, setOpened] = useState<string | null>();
  const [shown, setShown] = useState({ likely: PAGE, possible: PAGE, weak: PAGE });
  const [scanning, setScanning] = useState(true);
  const [error, setError] = useState("");
  const [problem, setProblem] = useState<{ id: string; text: string } | null>(
    null,
  );
  const [deciding, setDeciding] = useState<{
    key: string;
    action: Decision["action"];
  } | null>(null);
  const saving = deciding !== null;
  const [stale, setStale] = useState(false);
  const [categories, setCategories] = useState<Category[]>(data!.categories);
  const [record, setRecord] = useState<number | null>(null);
  const [editing, setEditing] = useState<TransactionWithSplits | null>(null);
  const { run, retry, uncertain } = useMoneyCommand(budgetId);
  const version = useResourceVersion("transactions");
  const generation = useRef(0);
  const unconfirmed = useRef<DuplicateGroup | null>(null);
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
  // Archived envelopes too, so what a merge gives back to one shows.
  useEffect(() => {
    let active = true;
    budgetRequest<Category[]>(TRANSACTION_CATEGORIES_API)
      .then((value) => {
        if (active && Array.isArray(value)) setCategories(value);
      })
      .catch(() => {
        /* The envelopes in use are already here. */
      });
    return () => {
      active = false;
    };
  }, []);
  const groups = scan?.groups ?? [];
  const openId =
    opened === undefined
      ? groups.filter((g) => g.likelihood === "likely").map(groupId)[0]
      : opened;
  async function decide(group: DuplicateGroup, decision?: Decision) {
    if (saving || !canEdit) return;
    setDeciding({ key: group.key, action: decision?.action ?? "keep" });
    setProblem(null);
    unconfirmed.current = group;
    try {
      const result = decision
        ? await run<{ action: Decision["action"]; removed: number }>(api, {
            ...decision,
            entries: group.entries.map(({ id, revision }) => ({ id, revision })),
          })
        : await retry<{ action: Decision["action"]; removed: number }>();
      toast.success(
        result.action === "keep"
          ? "Kept as separate transactions"
          : `Merged into one ${result.removed === 1 ? "entry" : `entry, ${result.removed} extra copies removed`}`,
        {
          description:
            result.action === "keep"
              ? "They won’t be suggested again."
              : "Your envelopes are up to date.",
        },
      );
      // Carry on with the next one in the list, right where this one was.
      const list = groups.filter((g) => g.likelihood === group.likelihood);
      const at = list.findIndex((g) => g.key === group.key);
      const next = list[at + 1] ?? list[at - 1];
      if (openId === groupId(group)) setOpened(next ? groupId(next) : null);
      setScan(
        (old) =>
          old && {
            scanned: old.scanned - result.removed,
            groups: old.groups.filter((g) => g.key !== group.key),
          },
      );
      if (result.removed)
        void refresh().catch(() =>
          toast.error(
            "The merge was saved, but envelope balances could not refresh.",
          ),
        );
      requestAnimationFrame(() =>
        (next
          ? document.getElementById(`dupe-${groupId(next)}`)
          : document.querySelector<HTMLElement>(".nl-dupe-panel > h2")
        )?.focus(),
      );
    } catch (e) {
      if (e instanceof BudgetRequestError && e.status === 409) setStale(true);
      setProblem({
        id: groupId(group),
        text:
          e instanceof BudgetRequestError && e.status < 500
            ? e.message
            : "We couldn’t tell if that was saved. Check again. It won’t be saved twice.",
      });
    } finally {
      setDeciding(null);
    }
  }
  const locked = saving || uncertain;
  const problemNotice = problem && (
    <>
      <p>{problem.text}</p>
      {uncertain && (
        <button
          className="nl-secondary"
          disabled={saving}
          onClick={() =>
            unconfirmed.current && void decide(unconfirmed.current)
          }
        >
          {saving ? "Checking…" : "Check again"}
        </button>
      )}
    </>
  );
  const list = (likelihood: Likelihood) => {
    const all = groups.filter((g) => g.likelihood === likelihood);
    return (
      <>
        <p>{sections[likelihood].about}</p>
        <ul className="nl-dupe-list">
          {all.slice(0, shown[likelihood]).map((group) => (
            <DuplicateGroupCard
              key={groupId(group)}
              group={group}
              categories={categories}
              open={openId === groupId(group)}
              disabled={!canEdit || locked || stale}
              deciding={deciding?.key === group.key ? deciding.action : null}
              problem={problem?.id === groupId(group) && problemNotice}
              onToggle={() =>
                setOpened(openId === groupId(group) ? null : groupId(group))
              }
              onDecide={(decision) => void decide(group, decision)}
              onOpenRecord={setRecord}
            />
          ))}
        </ul>
        {all.length > shown[likelihood] && (
          <button
            className="nl-secondary"
            onClick={() =>
              setShown({ ...shown, [likelihood]: shown[likelihood] + PAGE })
            }
          >
            Show {Math.min(PAGE, all.length - shown[likelihood])} more
          </button>
        )}
      </>
    );
  };
  const count = (likelihood: Likelihood) =>
    groups.filter((g) => g.likelihood === likelihood).length;
  return (
    <>
      <Link className="nl-duplicate-back" href="/new/transactions">
        ← Transactions
      </Link>
      <PageHeading
        eyebrow="Transactions"
        title="Find duplicates"
        description="See what may be in your budget more than once, and keep one of each."
      >
        <button
          className="nl-secondary"
          disabled={locked || scanning}
          onClick={() => {
            setProblem(null);
            void scanNow();
          }}
        >
          <RefreshCw size={15} className={scanning ? "animate-spin" : ""} />
          {scanning ? "Scanning…" : "Scan again"}
        </button>
      </PageHeading>
      <ReadOnlyNotice />
      {problem && !groups.some((g) => groupId(g) === problem.id) && (
        <div className="nl-notice nl-dupe-status" role="alert">
          {problemNotice}
        </div>
      )}
      {error && (
        <div className="nl-notice nl-dupe-status" role="alert">
          <p>{error}</p>
          <button
            className="nl-secondary"
            disabled={saving || scanning}
            onClick={() => void scanNow()}
          >
            {scanning ? "Scanning…" : "Scan again"}
          </button>
        </div>
      )}
      {!scan && !error && (
        <section className="nl-panel nl-dupe-panel">
          <h2>{sections.likely.title}</h2>
          <SkeletonRows
            kind="transactions"
            count={3}
            label="Scanning for duplicate transactions"
          />
        </section>
      )}
      {scan && !groups.length && (
        <section className="nl-panel nl-dupe-panel">
          <h2 tabIndex={-1}>{scanning ? "Checking for more…" : "No duplicates to review"}</h2>
          <p>
            {scanning
              ? "Looking for any that are left."
              : `Checked ${scan.scanned.toLocaleString()} ${scan.scanned === 1 ? "transaction" : "transactions"}. Come back after your next import.`}
          </p>
        </section>
      )}
      {(["likely", "possible"] as const).map(
        (likelihood) =>
          count(likelihood) > 0 && (
            <section
              className="nl-panel nl-dupe-panel"
              key={likelihood}
              aria-labelledby={`dupe-${likelihood}`}
            >
              <h2 id={`dupe-${likelihood}`} tabIndex={-1}>
                {sections[likelihood].title} <span>{count(likelihood)}</span>
              </h2>
              {list(likelihood)}
            </section>
          ),
      )}
      {count("weak") > 0 && (
        <details className="nl-panel nl-dupe-panel nl-dupe-weak">
          <summary>
            {sections.weak.title} <span>{count("weak")}</span>
          </summary>
          {list("weak")}
        </details>
      )}
      <details className="nl-panel nl-dupe-help">
        <summary>How duplicates are judged</summary>
        <p>
          Everything starts with the same amount, going the same way. Then the
          names, dates, accounts, and what your bank said decide how sure it is.
        </p>
        <p>
          <strong>Likely</strong> means the evidence points to one transaction:
          the bank gave both the same reference, one was pending and the other is
          from after it went through, or you typed one in and the same one came
          from an import.
        </p>
        <p>
          <strong>Possible</strong> means it could go either way, such as the same
          purchase in two accounts, or two that were both typed in.
        </p>
        <p>
          Money moving between your accounts isn’t a duplicate, and neither are
          two rows of the same bank file. Once you keep them as separate, they
          won’t be suggested again.
        </p>
      </details>
      {record !== null && (
        <TransactionReviewDetail
          id={record}
          transactions={[]}
          categories={categories}
          canEdit={canEdit && !locked}
          search=""
          onClose={() => setRecord(null)}
          onNavigate={setRecord}
          onEdit={(transaction) => {
            setRecord(null);
            setEditing(transaction);
          }}
        />
      )}
      {editing && (
        <GuardedTransactionEditor
          isOpen
          transaction={editing}
          categories={categories}
          onClose={() => setEditing(null)}
          onSuccess={() => {
            void scanNow();
            void refresh().catch(() => {});
          }}
        />
      )}
    </>
  );
}
