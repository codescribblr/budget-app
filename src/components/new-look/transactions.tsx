"use client";
import { SkeletonRows } from "./skeleton-sections";
import { SkeletonLine } from "./home-skeleton";
import { freshFetch as fetch } from "@/lib/view-freshness";
import { useResourceVersion } from "./use-resource-version";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  ArrowDownLeft,
  ArrowUpRight,
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  Copy,
  MoreHorizontal,
  Pencil,
  Plus,
  ReceiptText,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Upload,
  X,
} from "lucide-react";
import { toast } from "sonner";
import type {
  Category,
  MerchantGroup,
  Tag,
  TransactionWithSplits,
} from "@/lib/types";
import { money } from "@/lib/new-look";
import { parseLocalDate, formatLocalDate } from "@/lib/date-utils";
import { envelopeDetailHref } from "@/lib/envelope-navigation";
import {
  parseReviewFilters,
  reviewDatePreset,
  transactionReviewSorts,
  type ReviewSort,
  type TransactionReviewResult,
} from "@/lib/transaction-review";
import { allTags, matchedAmount } from "@/lib/split-tags";
import { TRANSACTION_CATEGORIES_API } from "@/lib/transaction-categories";
import { correctionImpact } from "@/lib/transaction-corrections";
import type { UsualEnvelopes } from "@/lib/usual-envelopes";
import { useShiftClickSelection } from "@/hooks/useShiftClickSelection";
import { useFeature } from "@/contexts/FeatureContext";
import { useImportPaths } from "@/components/import/use-import-paths";
import { DateRangeFilter } from "@/components/ui/date-range-filter";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
} from "@/components/ui/alert-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Checkbox } from "@/components/ui/checkbox";
import AddTransactionDialog from "@/components/transactions/AddTransactionDialog";
import { GuardedTransactionEditor } from "./transaction-editor";
import { useLinkedAction } from "./use-linked-action";
import { useMoneyCommand } from "./use-money-command";
import { guardedMetadata } from "./record-guard";
import { DataBoundary, budgetRequest, useBudget } from "./budget-context";
import { PageHeading, ReadOnlyNotice } from "./common";
import { TransactionFilter } from "./transaction-filters";
import { NativeSelect } from "./native-select";
import { TransactionCorrections } from "./transaction-corrections";
import { effectText } from "./budget-effect";
import { AccountPicker, EnvelopePicker } from "./transaction-row-pickers";
import { useRowCorrections } from "./use-row-corrections";
import { TransactionReviewDetail } from "./transaction-detail";

/** Undo stays long enough to read what happened first. */
const UNDO_TIME = 8000;

export function GuidedTransactions() {
  const { data } = useBudget();
  return (
    <DataBoundary>
      {data && <TransactionReview key={data.identity.activeAccountId} />}
    </DataBoundary>
  );
}
function TransactionReview() {
  const { data, canEdit, refresh: refreshBudget } = useBudget();
  const { importPath } = useImportPaths();
  const params = useSearchParams();
  const search = params.toString();
  const latestSearch = useRef(search);
  const renderedSearch = useRef(search);
  if (renderedSearch.current !== search) {
    latestSearch.current = search;
    renderedSearch.current = search;
  }
  const createCommand = useMoneyCommand(data?.identity.activeAccountId);
  const resourceVersion = useResourceVersion("transactions", "envelopes");
  const tagsEnabled = useFeature("tags");
  const [result, setResult] = useState<{
    key: string;
    value: TransactionReviewResult;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [searchText, setSearchText] = useState(params.get("q") || "");
  const [categories, setCategories] = useState<Category[]>(data!.categories);
  const [merchants, setMerchants] = useState<MerchantGroup[]>([]);
  const [tags, setTags] = useState<Tag[]>([]);
  const [optionsError, setOptionsError] = useState(false);
  const [optionsAttempt, setOptionsAttempt] = useState(0);
  const [selecting, setSelecting] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const selectedSnapshots = useRef(new Map<number, TransactionWithSplits>());
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<TransactionWithSplits | null>(null);
  const [deleting, setDeleting] = useState<TransactionWithSplits | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);
  const [corrections, setCorrections] = useState<
    TransactionWithSplits[] | null
  >(null);
  const listHeading = useRef<HTMLHeadingElement>(null);
  const query = useMemo(() => {
    const next = new URLSearchParams(search);
    ["transaction", "editId", "dateRange", "action"].forEach((key) =>
      next.delete(key),
    );
    return next.toString();
  }, [search]);
  let filters,
    filterError: string | null = null;
  try {
    filters = parseReviewFilters(new URLSearchParams(query));
  } catch (err) {
    filterError = err instanceof Error ? err.message : "Invalid filters";
    filters = parseReviewFilters(new URLSearchParams());
  }
  const loaded = result?.key === query ? result.value : null;
  const rows = loaded?.transactions || [];
  const change = useCallback(
    (
      updates: Record<string, string | null>,
      resetPage = true,
      push = false,
    ) => {
      const next = new URLSearchParams(latestSearch.current);
      for (const [key, value] of Object.entries(updates)) {
        if (value) next.set(key, value);
        else next.delete(key);
      }
      if (resetPage) {
        next.delete("page");
        next.delete("transaction");
        next.delete("editId");
      }
      // Read the latest requested URL as well as the latest rendered URL for rapid filter clicks.
      latestSearch.current = next.toString();
      // Native history keeps Next's search params in sync without a route
      // fetch that would remount the review and interrupt typing.
      window.history[push ? "pushState" : "replaceState"](
        null,
        "",
        `/new/transactions${next.size ? `?${next}` : ""}`,
      );
    },
    [],
  );
  const clearFilters = () => {
    setSearchText("");
    latestSearch.current = "";
    window.history.replaceState(null, "", "/new/transactions");
  };
  const urlSearch = params.get("q") || "";
  useEffect(() => setSearchText(urlSearch), [urlSearch]);
  useEffect(() => {
    if (searchText === urlSearch) return;
    const timer = setTimeout(() => change({ q: searchText.trim() }), 350);
    return () => clearTimeout(timer);
  }, [searchText, urlSearch, change]);
  useEffect(() => {
    setSelected(new Set());
  }, [query]);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(!result || result.key !== query);
    setError(null);
    fetch(`/api/transactions/review?${query}`, {
      signal: controller.signal,
      cache: "no-store",
    })
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok)
          throw new Error(body?.error || "Transactions could not be loaded.");
        if (
          !Array.isArray(body.transactions) ||
          !Number.isFinite(body.total) ||
          !body.summary
        )
          throw new Error("Transactions could not be loaded.");
        if (!controller.signal.aborted) {
          setResult({ key: query, value: body });
          setSelected(
            (old) =>
              new Set(
                [...old].filter((id) =>
                  body.transactions.some(
                    (t: TransactionWithSplits) => t.id === id,
                  ),
                ),
              ),
          );
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted)
          setError(err.message || "Transactions could not be loaded.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [query, attempt, resourceVersion]);
  useEffect(() => {
    const controller = new AbortController();
    setOptionsError(false);
    const get = async (url: string) => {
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok) throw new Error();
      const value = await response.json();
      if (!Array.isArray(value)) throw new Error();
      return value;
    };
    Promise.all([
      get(TRANSACTION_CATEGORIES_API),
      get("/api/merchant-groups"),
      tagsEnabled ? get("/api/tags") : Promise.resolve([]),
    ])
      .then(([cats, groups, labels]) => {
        if (!controller.signal.aborted) {
          setCategories(cats);
          setMerchants(groups);
          setTags(labels);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setOptionsError(true);
      });
    return () => controller.abort();
  }, [tagsEnabled, optionsAttempt]);
  useLinkedAction(canEdit, (action) => {
    if (action === "new") setAdding(true);
  });
  const editId = Number(params.get("editId"));
  useEffect(() => {
    if (!Number.isSafeInteger(editId) || editId <= 0 || !canEdit) return;
    const controller = new AbortController();
    fetch(`/api/transactions/${editId}`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error();
        const t = await response.json();
        if (!t?.id || !Array.isArray(t.splits)) throw new Error();
        if (!controller.signal.aborted) setEditing(t);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          toast.error("This transaction could not be opened.");
      });
    return () => controller.abort();
  }, [editId, canEdit]);
  function reload() {
    setAttempt((n) => n + 1);
  }
  function saved() {
    usual.current.clear();
    reload();
    void refreshBudget().catch(() =>
      toast.error(
        "The change was saved, but envelope balances could not refresh.",
      ),
    );
  }
  const transactionId = Number(params.get("transaction"));
  const openTransaction = (id: number) =>
    change({ transaction: String(id) }, false, true);
  const closeTransaction = () => change({ transaction: null }, false);
  const beginEdit = (t: TransactionWithSplits) => {
    closeTransaction();
    setEditing(t);
  };
  const beginDelete = (t: TransactionWithSplits) => {
    closeTransaction();
    setDeleting(t);
  };
  async function deleteTransaction() {
    if (!deleting || deletingBusy || !canEdit) return;
    setDeletingBusy(true);
    try {
      await budgetRequest(
        `/api/transactions/${deleting.id}`,
        guardedMetadata(deleting, data!.identity.activeAccountId),
        "DELETE",
      );
      toast.success("Transaction deleted");
      setDeleting(null);
      saved();
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "Could not confirm deletion. Refresh before trying again.",
      );
    } finally {
      setDeletingBusy(false);
    }
  }
  // Asked once per transaction, when somebody reaches for its envelope.
  const usual = useRef(new Map<number, Promise<UsualEnvelopes | null>>());
  const loadUsual = (id: number) => {
    if (!usual.current.has(id))
      usual.current.set(
        id,
        fetch(`/api/transactions/${id}/usual-envelopes`)
          .then((response) => (response.ok ? response.json() : null))
          .catch(() => null),
      );
    return usual.current.get(id)!;
  };
  const inList = useRowCorrections(data!.identity.activeAccountId, saved);
  /** The list shows a saved change before it has loaded again. */
  const showChange = (id: number, next: TransactionWithSplits) =>
    setResult(
      (old) =>
        old && {
          ...old,
          value: {
            ...old.value,
            transactions: old.value.transactions.map((t) =>
              t.id === id ? next : t,
            ),
          },
        },
    );
  /** Saves at once and offers the way back. */
  function chooseEnvelope(
    t: TransactionWithSplits,
    category: Category | null,
    undoing = false,
  ) {
    const patch = { category_id: category?.id ?? null };
    const before = categories.find((c) => c.id === t.splits[0]?.category_id);
    const effect = effectText(correctionImpact([t], patch, categories));
    inList.save({
      id: t.id,
      revision: t.revision,
      patch,
      field: "envelope",
      showing: category?.name ?? "No envelope",
      onSaved: (revision) => {
        const next: TransactionWithSplits = {
          ...t,
          revision,
          splits: category
            ? [
                {
                  // The list loads the saved part right after this.
                  id: 0,
                  created_at: "",
                  transaction_id: t.id,
                  category_id: category.id,
                  category_name: category.name,
                  amount: t.total_amount,
                },
              ]
            : [],
        };
        showChange(t.id, next);
        saved();
        const name = t.merchant_name || t.description;
        toast.success(
          undoing
            ? `${name} is back where it was`
            : category
              ? `${name} is in ${category.name} now`
              : `${name} has no envelope now`,
          {
            description: effect || undefined,
            duration: UNDO_TIME,
            // An archived envelope can't be chosen again.
            action:
              undoing || (t.splits.length && !before) || before?.is_archived
                ? undefined
                : {
                    label: "Undo",
                    onClick: () => chooseEnvelope(next, before ?? null, true),
                  },
          },
        );
      },
    });
  }
  function chooseAccount(
    t: TransactionWithSplits,
    {
      name,
      ...patch
    }: {
      account_id: number | null;
      credit_card_id: number | null;
      name: string;
    },
    undoing = false,
  ) {
    inList.save({
      id: t.id,
      revision: t.revision,
      patch,
      field: "account",
      showing: name,
      onSaved: (revision) => {
        const next = {
          ...t,
          ...patch,
          revision,
          account_name: patch.account_id ? name : undefined,
          credit_card_name: patch.credit_card_id ? name : undefined,
        };
        showChange(t.id, next);
        saved();
        const merchant = t.merchant_name || t.description;
        toast.success(
          undoing
            ? `${merchant} has no account again`
            : `${merchant} is in ${name} now`,
          undoing
            ? undefined
            : {
                duration: UNDO_TIME,
                action: {
                  label: "Undo",
                  onClick: () =>
                    chooseAccount(
                      next,
                      {
                        account_id: null,
                        credit_card_id: null,
                        name: "No account",
                      },
                      true,
                    ),
                },
              },
        );
      },
    });
  }
  const categoryOptions = categories
    .filter((c) => !c.is_buffer)
    .map((c) => ({
      value: String(c.id),
      label: `${c.name}${c.is_archived ? " · archived" : ""}`,
    }));
  const accountOptions = [
    ...data!.accounts.map((a) => ({ value: `account-${a.id}`, label: a.name })),
    ...data!.cards.map((c) => ({
      value: `card-${c.id}`,
      label: `${c.name} · card`,
    })),
  ];
  const filterGroups = [
    { key: "categoryId", label: "Envelopes", options: categoryOptions },
    { key: "accountId", label: "Accounts", options: accountOptions },
    {
      key: "merchantGroupId",
      label: "Merchants",
      options: merchants.map((m) => ({
        value: String(m.id),
        label: m.display_name,
      })),
    },
    ...(tagsEnabled
      ? [
          {
            key: "tags",
            label: "Tags",
            options: tags.map((t) => ({ value: String(t.id), label: t.name })),
          },
        ]
      : []),
  ];
  const chips = filterGroups.flatMap((group) =>
    (params.get(group.key)?.split(",").filter(Boolean) || []).map((value) => ({
      key: group.key,
      value,
      label:
        group.options.find((o) => o.value === value)?.label ||
        `${group.label}: ${value}`,
    })),
  );
  const hasFilters = !!(
    chips.length ||
    filters.q ||
    filters.startDate ||
    filters.endDate ||
    filters.types.length ||
    filters.attention !== "all" ||
    filterError
  );
  for (const row of rows)
    if (selected.has(row.id) && !selectedSnapshots.current.has(row.id))
      selectedSnapshots.current.set(row.id, row);
  for (const id of selectedSnapshots.current.keys())
    if (!selected.has(id)) selectedSnapshots.current.delete(id);
  const selectRow = useShiftClickSelection(
    rows,
    (t) => t.id,
    selected,
    setSelected,
    query,
  );
  const envelopeHref = (t: TransactionWithSplits) => {
    const split = t.splits[0];
    const c = categories.find((c) => c.id === split?.category_id);
    return c && !c.is_system && !c.is_buffer && !c.is_archived
      ? envelopeDetailHref(split.category_id, search)
      : undefined;
  };
  const partial = !!(filters.categories.length || filters.tags.length);
  const chosen = [
    filters.categories.length && "envelopes",
    filters.tags.length && "tags",
  ]
    .filter(Boolean)
    .join(" and ");
  const amountScope = partial
    ? `Amounts in selected ${chosen}`
    : "All matching transactions";
  return (
    <div className="nl-transactions">
      <PageHeading
        eyebrow="Your spending history"
        title="Transactions"
        description="Find a purchase, see where it belongs, and make the details right."
      >
        <div className="nl-tx-heading-actions">
          <Link className="nl-secondary" href="/new/transactions/duplicates">
            <Copy size={15} /> Find duplicates
          </Link>
          <button
            className="nl-secondary"
            data-tour="add-transaction"
            disabled={!canEdit}
            onClick={() => setAdding(true)}
          >
            <Plus size={15} />
            Add transaction
          </button>
          <Link className="nl-primary" data-tour="import" href={importPath()}>
            <Upload size={16} />
            Import CSVs
          </Link>
        </div>
      </PageHeading>
      <ReadOnlyNotice />
      <section
        className="nl-tx-workspace"
        aria-label="Find and review transactions"
      >
        <div className="nl-tx-toolbar">
          <label className="nl-tx-search">
            <Search size={18} aria-hidden="true" />
            <input
              aria-label="Search merchants or descriptions"
              placeholder="Search merchants or descriptions…"
              maxLength={200}
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
            />
            {searchText && (
              <button
                aria-label="Clear search"
                onClick={() => {
                  setSearchText("");
                  change({ q: null });
                }}
              >
                <X size={15} />
              </button>
            )}
          </label>
          <DateRangeFilter
            start={parseLocalDate(filters.startDate || "") || undefined}
            end={parseLocalDate(filters.endDate || "") || undefined}
            preset={{
              value:
                params.get("dateRange") ||
                (filters.startDate || filters.endDate ? "custom" : "all"),
              onChange: (value) => {
                if (value === "custom") {
                  change({ dateRange: "custom" }, false);
                  return;
                }
                const range = reviewDatePreset(value);
                change({
                  dateRange: value,
                  startDate: range.start,
                  endDate: range.end,
                });
              },
            }}
            onChange={(start, end) =>
              change({
                startDate: start ? formatLocalDate(start) : null,
                endDate: end ? formatLocalDate(end) : null,
                dateRange: "custom",
              })
            }
          />
        </div>
        <div className="nl-tx-filterbar" data-expanded={showFilters}>
          <button
            className="nl-tx-mobile-filters"
            aria-expanded={showFilters}
            onClick={() => setShowFilters((value) => !value)}
          >
            <SlidersHorizontal size={14} />
            Filters{chips.length > 0 ? ` · ${chips.length}` : ""}
          </button>
          <span className="nl-tx-filter-label">
            <SlidersHorizontal size={14} />
            Filter
          </span>
          {filterGroups.map((group) => (
            <TransactionFilter
              key={group.key}
              label={group.label}
              options={group.options}
              values={params.get(group.key)?.split(",").filter(Boolean) || []}
              onChange={(values) => change({ [group.key]: values.join(",") })}
              hint={
                group.key === "tags" ? "Matches every selected tag." : undefined
              }
            />
          ))}
          <NativeSelect
            aria-label="Review missing details"
            className="nl-select nl-tx-attention"
            value={filters.attention}
            onChange={(e) =>
              change({
                attention: e.target.value === "all" ? null : e.target.value,
              })
            }
          >
            <option value="all">All records</option>
            <option value="envelope">Without an envelope</option>
            <option value="account">Without an account</option>
          </NativeSelect>
          {hasFilters && (
            <button className="nl-tx-clear" onClick={clearFilters}>
              Clear filters
            </button>
          )}
        </div>
        {optionsError && (
          <p className="nl-tx-options-error" role="alert">
            Some filter options could not load.{" "}
            <button onClick={() => setOptionsAttempt((n) => n + 1)}>
              Retry options
            </button>
          </p>
        )}
        {!!chips.length && (
          <div className="nl-tx-chips">
            {chips.map((chip) => (
              <button
                key={`${chip.key}-${chip.value}`}
                aria-label={`Remove ${chip.label} filter`}
                onClick={() =>
                  change({
                    [chip.key]: params
                      .get(chip.key)!
                      .split(",")
                      .filter((v) => v !== chip.value)
                      .join(","),
                  })
                }
              >
                {chip.label}
                <X size={12} />
              </button>
            ))}
          </div>
        )}
        <div
          className="nl-tx-overview"
          aria-label="Totals for all matching transactions"
          aria-busy={loading}
        >
          <div>
            <span>
              <ArrowUpRight size={15} />
              Money out
            </span>
            <strong>
              {loading ? (
                <SkeletonLine width={92} height={26} />
              ) : error ? (
                "—"
              ) : (
                money(loaded?.summary.expenses || 0)
              )}
            </strong>
            <small>Recorded expenses</small>
          </div>
          <div>
            <span>
              <ArrowDownLeft size={15} />
              Money in
            </span>
            <strong>
              {loading ? (
                <SkeletonLine width={92} height={26} />
              ) : error ? (
                "—"
              ) : (
                money(loaded?.summary.income || 0)
              )}
            </strong>
            <small>Income & refunds</small>
          </div>
          <div>
            <span>
              <ReceiptText size={15} />
              Records
            </span>
            <strong>
              {loading ? (
                <SkeletonLine width={92} height={26} />
              ) : error ? (
                "—"
              ) : (
                (loaded?.total || 0).toLocaleString()
              )}
            </strong>
            <small>{amountScope}</small>
          </div>
        </div>
        <div className="nl-tx-overview-note">
          {partial
            ? `For a split transaction, amounts include only the part in the selected ${chosen}. `
            : ""}
          Recorded transactions only. Spending you haven’t imported yet isn’t
          included.
        </div>
      </section>
      <section
        className="nl-tx-history"
        aria-labelledby="transaction-history-heading"
      >
        <div className="nl-tx-list-top">
          <div>
            <p className="nl-eyebrow">Follow your spending</p>
            <h2
              id="transaction-history-heading"
              ref={listHeading}
              tabIndex={-1}
            >
              Transaction history
            </h2>
          </div>
          <div className="nl-tx-list-tools">
            <button
              className="nl-tx-icon-button"
              disabled={loading}
              aria-label="Refresh transactions"
              onClick={reload}
            >
              <RefreshCw size={16} className={loading ? "animate-spin" : ""} />
            </button>
            <NativeSelect
              className="nl-select"
              aria-label="Transaction order"
              value={filters.sort}
              onChange={(e) => change({ sort: e.target.value })}
            >
              {Object.entries(transactionReviewSorts).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </NativeSelect>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  className="nl-tx-icon-button"
                  aria-label="More transaction tools"
                >
                  <MoreHorizontal size={19} />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem
                  disabled={!canEdit}
                  onSelect={() => {
                    setSelecting(true);
                    requestAnimationFrame(() =>
                      document
                        .getElementById("transaction-selection")
                        ?.scrollIntoView({
                          block: "center",
                          behavior: "instant",
                        }),
                    );
                  }}
                >
                  <Pencil size={15} /> Edit several transactions
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
        <div className="nl-tx-list-controls">
          <div className="nl-filters" aria-label="Transaction type">
            {[
              ["", "All"],
              ["expense", "Expenses"],
              ["income", "Income & refunds"],
            ].map(([value, label]) => (
              <button
                key={value}
                className={filters.types.join(",") === value ? "active" : ""}
                aria-pressed={filters.types.join(",") === value}
                onClick={() => change({ transactionType: value })}
              >
                {label}
              </button>
            ))}
          </div>
          <button
            className="nl-activity-link"
            disabled={!canEdit || loading || !!error}
            onClick={() => {
              setSelecting(!selecting);
              setSelected(new Set());
            }}
          >
            {selecting ? "Done selecting" : "Select transactions"}
          </button>
        </div>
        {selecting && (
          <div id="transaction-selection" className="nl-tx-selection">
            <label>
              <Checkbox
                aria-label="Select all transactions on this page"
                checked={
                  rows.length > 0 && selected.size === rows.length
                    ? true
                    : selected.size
                      ? "indeterminate"
                      : false
                }
                disabled={loading || !rows.length}
                onCheckedChange={(checked) =>
                  setSelected(
                    checked ? new Set(rows.map((t) => t.id)) : new Set(),
                  )
                }
              />
              <span>
                {selected.size
                  ? `${selected.size} selected on this page`
                  : "Select transactions to change together"}
                {rows.length > 2 && (
                  <small className="nl-tx-shift-hint">
                    Hold Shift and click to select everything in between.
                  </small>
                )}
              </span>
            </label>
            <div>
              <button
                className="nl-primary"
                disabled={!selected.size || loading || !canEdit}
                onClick={() =>
                  setCorrections(
                    [...selected]
                      .map((id) => selectedSnapshots.current.get(id)!)
                      .filter(Boolean),
                  )
                }
              >
                <Pencil size={14} />{" "}
                {selected.size
                  ? `Edit ${selected.size} transaction${selected.size === 1 ? "" : "s"}`
                  : "Edit transactions"}
              </button>
            </div>
          </div>
        )}
        {inList.unconfirmed && (
          <div className="nl-notice nl-tx-unconfirmed" role="alert">
            <p>
              We couldn’t confirm your last change, so it may or may not be
              saved. {inList.unconfirmed}
            </p>
            <button
              className="nl-secondary"
              disabled={inList.checking}
              onClick={() => void inList.check()}
            >
              {inList.checking ? "Checking…" : "Check and finish it"}
            </button>
          </div>
        )}
        {error || filterError ? (
          <div className="nl-tx-empty" role="alert">
            <ReceiptText size={26} />
            <h3>{filterError || "Your history could not be loaded"}</h3>
            <p>{filterError ? "Clear the filters to start again." : error}</p>
            <button
              className="nl-secondary"
              onClick={filterError ? clearFilters : reload}
            >
              {filterError ? "Clear filters" : "Try again"}
            </button>
          </div>
        ) : loading ? (
          <SkeletonRows
            kind="transactions"
            count={6}
            label="Loading transactions"
          />
        ) : !rows.length ? (
          <div className="nl-tx-empty">
            <ReceiptText size={28} />
            <h3>
              {loaded?.total
                ? "No records on this page"
                : hasFilters
                  ? "No transactions match these filters"
                  : "Your spending story starts here"}
            </h3>
            <p>
              {loaded?.total
                ? "Return to the first page to see matching transactions."
                : hasFilters
                  ? "Try a wider date range or remove a filter."
                  : "Import a CSV from your bank or card to bring your purchases into view."}
            </p>
            {loaded?.total ? (
              <button
                className="nl-secondary"
                onClick={() => change({ page: "1" }, false)}
              >
                First page
              </button>
            ) : hasFilters ? (
              <button className="nl-secondary" onClick={clearFilters}>
                Clear filters
              </button>
            ) : (
              <Link className="nl-primary" href={importPath()}>
                Import transactions
              </Link>
            )}
          </div>
        ) : (
          <>
            <div className="nl-tx-table-wrap">
              <table
                className={`nl-tx-table ${selecting ? "is-selecting" : ""}`}
              >
                <thead>
                  <tr>
                    {selecting && (
                      <th className="nl-tx-select-cell">
                        <span className="sr-only">Select</span>
                      </th>
                    )}
                    <SortHeader
                      label="Date"
                      sorts={["newest", "oldest"]}
                      sort={filters.sort}
                      onSort={(sort) => change({ sort })}
                    />
                    <SortHeader
                      label="Transaction"
                      sorts={["merchant"]}
                      sort={filters.sort}
                      onSort={(sort) => change({ sort })}
                    />
                    <th>Envelope</th>
                    <th>Account</th>
                    <SortHeader
                      className="nl-tx-right"
                      label={partial ? "Matching" : "Amount"}
                      sorts={["largest", "smallest"]}
                      sort={filters.sort}
                      onSort={(sort) => change({ sort })}
                    />
                    <th>
                      <span className="sr-only">Edit</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((t) => {
                    const amount = matchedAmount(t, filters),
                      tags = allTags(t),
                      incoming = t.transaction_type === "income";
                    const merchant = t.merchant_name || t.description;
                    const saving = inList.saving.get(t.id);
                    const names = [
                      ...new Set(t.splits.map((s) => s.category_name)),
                    ];
                    return (
                      <tr key={t.id} data-selected={selected.has(t.id)}>
                        {selecting && (
                          <td className="nl-tx-select-cell">
                            <Checkbox
                              aria-label={`Select ${merchant} on ${t.date}`}
                              checked={selected.has(t.id)}
                              onClick={(event) =>
                                selectRow(t.id, event, !selected.has(t.id))
                              }
                            />
                          </td>
                        )}
                        <td className="nl-tx-date">
                          <time dateTime={t.date}>
                            {parseLocalDate(t.date)?.toLocaleDateString(
                              "en-US",
                              { month: "short", day: "numeric" },
                            ) || t.date}
                            <small>{t.date.slice(0, 4)}</small>
                          </time>
                        </td>
                        <td className="nl-tx-description">
                          <button
                            onClick={() => openTransaction(t.id)}
                            aria-label={`Review ${merchant}, ${money(t.total_amount)}, ${t.date}`}
                          >
                            <span
                              className={`nl-tx-avatar ${incoming ? "incoming" : ""}`}
                              aria-hidden="true"
                            >
                              {incoming ? (
                                <ArrowDownLeft size={19} />
                              ) : (
                                merchant.slice(0, 1).toUpperCase()
                              )}
                            </span>
                            <span>
                              <strong>{merchant}</strong>
                              <small>
                                {t.description.toLowerCase() !==
                                merchant.toLowerCase()
                                  ? t.description
                                  : incoming
                                    ? "Income or refund"
                                    : "Expense"}
                                {t.is_historical && " · Historical"}
                              </small>
                              {!!tags.length && (
                                <span className="nl-tx-row-tags">
                                  {tags.map((tag) => tag.name).join(" · ")}
                                </span>
                              )}
                            </span>
                          </button>
                        </td>
                        <td className="nl-tx-envelope">
                          {t.splits.length > 1 ? (
                            <button onClick={() => openTransaction(t.id)}>
                              {names.length > 1
                                ? `${names.length} envelopes`
                                : `${t.splits.length} splits`}
                              <small>{names.join(", ")}</small>
                            </button>
                          ) : canEdit ? (
                            <EnvelopePicker
                              transaction={t}
                              categories={categories}
                              saving={
                                saving?.field === "envelope"
                                  ? saving.name
                                  : undefined
                              }
                              disabled={!!inList.unconfirmed || !!saving}
                              href={envelopeHref(t)}
                              loadUsual={loadUsual}
                              onChoose={(category) =>
                                chooseEnvelope(t, category)
                              }
                              onSplit={() => beginEdit(t)}
                            />
                          ) : envelopeHref(t) ? (
                            <Link href={envelopeHref(t)!}>
                              {t.splits[0].category_name}
                            </Link>
                          ) : (
                            <span>
                              {t.splits[0]?.category_name ?? "No envelope"}
                            </span>
                          )}
                        </td>
                        <td className="nl-tx-account">
                          {t.account_name ||
                            t.credit_card_name ||
                            (canEdit ? (
                              <AccountPicker
                                transaction={t}
                                saving={
                                  saving?.field === "account"
                                    ? saving.name
                                    : undefined
                                }
                                disabled={!!inList.unconfirmed || !!saving}
                                onChoose={(place) => chooseAccount(t, place)}
                              />
                            ) : (
                              "No account"
                            ))}
                        </td>
                        <td
                          className={`nl-tx-amount ${incoming ? "nl-accent" : ""}`}
                        >
                          <strong>
                            {incoming ? "+" : "−"}
                            {money(amount)}
                          </strong>
                          {amount !== t.total_amount && (
                            <small>of {money(t.total_amount)} total</small>
                          )}
                        </td>
                        <td className="nl-tx-edit">
                          <button
                            className="nl-tx-icon-button"
                            disabled={!canEdit}
                            aria-label={`Edit ${merchant}`}
                            onClick={() => beginEdit(t)}
                          >
                            <Pencil size={15} />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="nl-tx-pagination">
              <span>
                {((filters.page - 1) * filters.pageSize + 1).toLocaleString()}–
                {Math.min(
                  filters.page * filters.pageSize,
                  loaded!.total,
                ).toLocaleString()}{" "}
                of {loaded!.total.toLocaleString()} records
              </span>
              <label>
                Show
                <NativeSelect
                  className="nl-select"
                  aria-label="Transactions per page"
                  value={filters.pageSize}
                  onChange={(e) => change({ pageSize: e.target.value })}
                >
                  {[25, 50, 100].map((size) => (
                    <option key={size} value={size}>
                      {size}
                    </option>
                  ))}
                </NativeSelect>
              </label>
              <div>
                <button
                  aria-label="Previous page"
                  disabled={filters.page === 1}
                  onClick={() => {
                    change({ page: String(filters.page - 1) }, false);
                    listHeading.current?.focus();
                    listHeading.current?.scrollIntoView({ block: "start" });
                  }}
                >
                  <ChevronLeft size={17} />
                </button>
                <span>
                  Page {filters.page} of {loaded!.totalPages}
                </span>
                <button
                  aria-label="Next page"
                  disabled={filters.page >= loaded!.totalPages}
                  onClick={() => {
                    change({ page: String(filters.page + 1) }, false);
                    listHeading.current?.focus();
                    listHeading.current?.scrollIntoView({ block: "start" });
                  }}
                >
                  <ChevronRight size={17} />
                </button>
              </div>
            </div>
          </>
        )}
      </section>
      {Number.isSafeInteger(transactionId) && transactionId > 0 && (
        <TransactionReviewDetail
          key={transactionId}
          id={transactionId}
          transactions={rows}
          categories={categories}
          canEdit={canEdit && !loading}
          search={search}
          onClose={closeTransaction}
          onNavigate={(id) => change({ transaction: String(id) }, false)}
          onEdit={beginEdit}
          onDelete={beginDelete}
        />
      )}
      {adding && (
        <AddTransactionDialog
          uncertain={createCommand.uncertain}
          onCommit={async (payload) => {
            await createCommand.run("/api/transactions", payload);
          }}
          isOpen
          onClose={() => {
            if (createCommand.uncertain) {
              toast.info(
                "Check the transaction outcome before closing this editor.",
              );
              return;
            }
            setAdding(false);
          }}
          categories={categories}
          onSuccess={saved}
        />
      )}
      {editing && (
        <GuardedTransactionEditor
          isOpen
          transaction={rows.find((t) => t.id === editing.id) ?? editing}
          categories={categories}
          merchantGroups={merchants}
          onClose={() => {
            setEditing(null);
            if (editId) change({ editId: null }, false);
          }}
          onSuccess={saved}
        />
      )}
      <AlertDialog
        open={!!deleting}
        onOpenChange={(open) => {
          if (!open && !deletingBusy) setDeleting(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this transaction?</AlertDialogTitle>
            <AlertDialogDescription>
              {deleting?.description} · {money(deleting?.total_amount || 0)}.
              Deleting removes the record and reverses its effect on envelope
              balances. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deletingBusy}>
              Keep transaction
            </AlertDialogCancel>
            <button
              className="nl-danger"
              disabled={deletingBusy || !canEdit}
              onClick={() => void deleteTransaction()}
            >
              {deletingBusy ? "Deleting…" : "Delete transaction"}
            </button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {corrections && (
        <TransactionCorrections
          records={corrections}
          categories={categories}
          onClose={() => setCorrections(null)}
          onApplied={() => {
            setSelected(new Set());
            saved();
          }}
        />
      )}
    </div>
  );
}

/** A heading that sorts every match, not only this page. */
function SortHeader({
  label,
  sorts,
  sort,
  onSort,
  className,
}: {
  label: string;
  /** The first click gives the first one. Clicking again gives the next, or newest first. */
  sorts: [ReviewSort, ReviewSort?];
  sort: ReviewSort;
  onSort: (sort: ReviewSort) => void;
  className?: string;
}) {
  const active = sorts.includes(sort);
  const up = ["oldest", "smallest", "merchant"].includes(sort);
  const next = sort === sorts[0] ? (sorts[1] ?? "newest") : sorts[0];
  return (
    <th
      className={className}
      aria-sort={active ? (up ? "ascending" : "descending") : undefined}
    >
      <button
        type="button"
        className="nl-tx-sort"
        data-active={active}
        title={transactionReviewSorts[next]}
        onClick={() => onSort(next)}
      >
        {label}
        {active && !up ? (
          <ArrowDown size={12} aria-hidden="true" />
        ) : (
          <ArrowUp size={12} aria-hidden="true" />
        )}
      </button>
    </th>
  );
}
