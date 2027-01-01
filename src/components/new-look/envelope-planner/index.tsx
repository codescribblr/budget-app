"use client";

import { useEffect, useState, useRef, useMemo } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import {
  Ellipsis,
  ArrowUp,
  ArrowDown,
  ArrowUpRight,
  ArrowDownRight,
  ArrowRight,
  ArrowRightLeft,
  ArrowUpDown,
  ChevronRight,
  CalendarDays,
  Plus,
  Search,
  X,
  TriangleAlert,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from "@/components/ui/dropdown-menu";
import { useFeatures } from "@/contexts/FeatureContext";
import {
  envelopeReviewTarget,
  envelopeReviewHref,
  envelopeFilter,
  type EnvelopeTab,
} from "@/lib/envelope-navigation";
import { cents, parseMoney } from "@/lib/new-look";
import {
  calculateEnvelopeHistory,
  planningMonths,
  type HistoryRange,
} from "@/lib/envelope-planning-history";
import { useEnvelopePlan } from "../use-envelope-plan";
import { useEnvelopeHistory } from "../use-envelope-history";
import { DataBoundary, useBudget } from "../budget-context";
import { NativeSelect } from "../native-select";
import { ReadOnlyNotice } from "../common";
import { SkeletonLine } from "../home-skeleton";
import { EnvelopeMoneyDialog } from "../envelope-money-dialog";
import { useLinkedAction } from "../use-linked-action";
import { Panel, type View } from "./panel";
import { Review, NewEnvelope } from "./editor";
import {
  Summary,
  PlannerDialog,
  MoneyField,
  Badge,
  IconButton,
  name,
  monthLabel,
  join,
  money,
  gap,
  gapAmount,
  gapTitle,
  type Row,
} from "./shared";

export function GuidedEnvelopes() {
  const { data } = useBudget();
  return (
    <DataBoundary>
      {data && (
        <Planner key={data.userId + ":" + data.identity.activeAccountId} />
      )}
    </DataBoundary>
  );
}

function Signal({ row, failed }: { row: Row; failed: boolean }) {
  const e = row.analysis;
  if (!e) return failed ? <>—</> : <SkeletonLine width="65%" height={20} />;
  const Icon =
    e.rec === "up" ? ArrowUpRight : e.rec === "down" ? ArrowDownRight : null;
  return (
    <span
      className={"signal " + e.rec}
      title={e.why}
      aria-label={
        !Icon
          ? e.rec === "none"
            ? "No suggestion"
            : "Hold"
          : (e.rec === "up" ? "Increase by " : "Decrease by ") +
            money(Math.abs(e.delta!))
      }
    >
      {Icon ? (
        <>
          <Icon />
          {money(Math.abs(e.delta!))}
        </>
      ) : e.rec === "hold" ? (
        "Hold"
      ) : (
        "—"
      )}
    </span>
  );
}

type SortKey =
  | "name"
  | "monthly"
  | "average"
  | "available"
  | "delta"
  | "order"
  | "attention";
const sortOptions: [SortKey, string][] = [
  ["order", "Envelope order"],
  ["attention", "Needs attention first"],
  ["name", "Name"],
  ["monthly", "Monthly budget"],
  ["average", "Average spending"],
  ["available", "Available"],
  ["delta", "Suggestion"],
];
function sortRows(a: Row, b: Row, key: SortKey) {
  const metric = (r: Row) =>
    key === "average"
      ? r.analysis?.average
      : key === "delta"
        ? r.analysis?.delta
        : key === "monthly"
          ? r.monthly
          : key === "attention"
            ? r.available < 0
              ? 0
              : r.available === 0
                ? 1
                : 2
            : r.available;
  if (key === "name") return name(a).localeCompare(name(b));
  if (key === "order")
    return a.category.sort_order - b.category.sort_order || a.id - b.id;
  return (metric(a) ?? -Infinity) - (metric(b) ?? -Infinity);
}
function Planner() {
  const { today, data } = useBudget();
  const features = useFeatures(),
    plan = useEnvelopePlan(),
    history = useEnvelopeHistory();
  const params = useSearchParams();
  const [desktop, setDesktop] = useState(false);
  const [selected, choose] = useState<number | null>(null),
    [inspecting, show] = useState(false);
  const [tab, setTab] = useState<View>("Overview"),
    [range, setRange] = useState<HistoryRange>(12),
    [table, setTable] = useState(false),
    [month, setMonth] = useState(12);
  // Refunds come off spending, as they do in Reports, unless somebody turns that off.
  const [creditView, adjust] = useState<Record<number, boolean>>({});
  const [dialog, setDialog] = useState<"new" | "review" | "discard" | null>(
    null,
  );
  const [action, setAction] = useState<{
    categoryId: number | null;
    initialTab: EnvelopeTab;
  } | null>(null);
  const [search, setSearch] = useState(""),
    [extraFilter, setExtraFilter] = useState("all");
  const paramFilter = envelopeFilter(params);
  const filter = paramFilter !== "all" ? paramFilter : extraFilter;
  const [sort, setSort] = useState<[SortKey, number]>(["order", 1]);
  const [pinned, pin] = useState<{ id: number; index: number } | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  useLinkedAction(plan.canEdit, (a) => {
    if (a === "new") setDialog("new");
  });
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1060px)");
    function resize() {
      setDesktop(mq.matches);
      if (mq.matches) show(false);
    }
    function key(ev: KeyboardEvent) {
      if (
        ev.key === "/" &&
        !ev.ctrlKey &&
        !ev.metaKey &&
        !ev.altKey &&
        !document.querySelector('[role="dialog"]') &&
        ev.target instanceof HTMLElement &&
        !ev.target.closest("input,select,textarea,[contenteditable]")
      ) {
        ev.preventDefault();
        searchRef.current?.focus();
      }
    }
    resize();
    mq.addEventListener("change", resize);
    window.addEventListener("keydown", key);
    return () => {
      mq.removeEventListener("change", resize);
      window.removeEventListener("keydown", key);
    };
  }, []);
  const review = params.get("review");
  useEffect(() => {
    if (!review || !/^[1-9]\d*$/.test(review) || !data) return;
    const id = Number(review);
    const query = new URLSearchParams(params.toString());
    query.delete("review");
    // A report's suggestion opens on the same months it was worked out from.
    const months = Number(query.get("months"));
    if (months === 3 || months === 6 || months === 12) setRange(months);
    query.delete("months");
    query.delete("filter");
    query.delete("envelope");
    query.delete("tab");
    window.history.replaceState(
      null,
      "",
      "/new/budget" + (query.size ? "?" + query : ""),
    );
    if (
      data.categories.some(
        (c) => c.id === id && !c.is_archived && !c.is_buffer && !c.is_system,
      )
    ) {
      setSearch("");
      setExtraFilter("all");
      choose(id);
      setTab("Overview");
      if (window.matchMedia("(min-width: 1060px)").matches)
        requestAnimationFrame(() =>
          document
            .querySelector('[data-plan-id="' + id + '"]')
            ?.scrollIntoView({ block: "nearest" }),
        );
      else show(true);
    }
  }, [review, data, params]);
  const rows = useMemo(() => {
    const funding = new Map(
      data?.funding.categories.map((c) => [c.categoryId, c.fundedAmount]),
    );
    return plan.rows.map((r): Row => {
      const available = cents(r.category.current_balance) / 100;
      const type =
        r.draft.purpose === "accumulation"
          ? "annual"
          : r.draft.purpose === "target_balance"
            ? "reserve"
            : "monthly";
      const analysis = history.data
        ? calculateEnvelopeHistory(
            {
              type,
              plan: r.monthly,
              target: parseMoney(r.draft.target),
              goal: r.category.is_goal,
              available,
            },
            history.data.envelopes[r.id],
            range,
            creditView[r.id] ?? true,
          )
        : null;
      return { ...r, available, funded: funding.get(r.id) ?? 0, analysis };
    });
  }, [data, plan.rows, history.data, range, creditView]);
  if (!data) return null;
  const state = {
    months: history.data?.months ?? planningMonths(today.slice(0, 7)),
    failure: history.error,
    retry: history.retry,
  };
  const totals = {
      budget: plan.total,
      income: cents(data.summary.monthly_net_income) / 100,
    },
    difference = gap(totals);
  const count = plan.changed.length;
  const filters: [string, string, (row: Row) => boolean][] = [
    ["all", "All envelopes", () => true],
    [
      "suggested",
      desktop ? "Suggested changes" : "Suggestions",
      (r) => !!r.analysis?.delta,
    ],
    [
      "negative",
      desktop ? "Needs covering" : "Overdrawn",
      (r) => r.available < 0,
    ],
    [
      "surplus",
      "Extra to review",
      (r) =>
        !r.category.is_goal &&
        r.draft.purpose === "monthly_expense" &&
        r.monthly != null &&
        r.monthly > 0 &&
        r.available > r.monthly,
    ],
    [
      "annual",
      desktop ? "Yearly expenses" : "Yearly",
      (r) => r.draft.purpose === "accumulation",
    ],
    ["reserve", "Reserves", (r) => r.draft.purpose === "target_balance"],
    ["draft", "Unsaved edits", (r) => r.dirty],
  ];
  const include = filters.find((f) => f[0] === filter)![2];
  const [prop, dir] = sort;
  const shown = rows
    .filter(
      (r) =>
        include(r) &&
        name(r).toLowerCase().includes(search.toLowerCase().trim()),
    )
    .sort((a, b) => dir * sortRows(a, b, prop));
  if (pinned) {
    const row = rows.find((r) => r.id === pinned.id);
    if (row) {
      const at = shown.indexOf(row);
      if (at >= 0) shown.splice(at, 1);
      shown.splice(pinned.index, 0, row);
    }
  }
  const active = rows.find((r) => r.id === selected) ?? shown[0] ?? rows[0];
  const linked = envelopeReviewTarget(params);
  const popup =
    action ??
    (linked.categoryId && rows.some((r) => r.id === linked.categoryId)
      ? { categoryId: linked.categoryId, initialTab: linked.tab }
      : null);
  const openMoney = (categoryId: number | null, initialTab: EnvelopeTab) =>
    setAction({ categoryId, initialTab });
  function closeMoney() {
    setAction(null);
    if (linked.categoryId)
      window.history.replaceState(
        null,
        "",
        envelopeReviewHref(null, "adjust", params.toString()),
      );
  }
  function setFilter(next: string) {
    setExtraFilter(["negative", "surplus"].includes(next) ? "all" : next);
    const query = new URLSearchParams(params.toString());
    if (next === "negative" || next === "surplus") query.set("filter", next);
    else query.delete("filter");
    window.history.replaceState(
      null,
      "",
      "/new/budget" + (query.size ? "?" + query : ""),
    );
    choose(null);
  }
  function clear() {
    setSearch("");
    setFilter("all");
  }
  function select(id: number, inline = false) {
    choose(id);
    if (id !== selected) {
      const recent =
        rows
          .find((r) => r.id === id)
          ?.analysis?.history.findLastIndex((m) => m != null && m.length > 0) ??
        -1;
      setMonth(tab === "Activity" && recent >= 0 ? recent : 12);
      if (inline) setTab("Overview");
    }
    if (!desktop && !inline) show(true);
  }
  function reveal(id: number) {
    if (desktop)
      requestAnimationFrame(() =>
        document
          .querySelector('[data-plan-id="' + id + '"]')
          ?.scrollIntoView({ block: "nearest" }),
      );
  }
  function cycle(delta: number) {
    const i = shown.findIndex((r) => r.id === active?.id);
    const id =
      shown[i === -1 ? 0 : (i + delta + shown.length) % shown.length]?.id;
    if (id) {
      select(id);
      reveal(id);
    }
  }
  function editInPanel(id: number, view: View) {
    setDialog(null);
    clear();
    select(id);
    setTab(view);
    reveal(id);
  }
  function heading(key: SortKey, title: string) {
    const Icon = prop === key ? (dir === 1 ? ArrowUp : ArrowDown) : ArrowUpDown;
    return (
      <button
        className={prop === key ? "sorted" : ""}
        onClick={() => setSort([key, prop === key ? -dir : 1])}
        title={"Sort by " + title.toLowerCase()}
      >
        {title}
        <Icon size={12} />
      </button>
    );
  }
  const close = () => setDialog(null);
  const panelPlan = {
    ...plan,
    edit: (id: number, patch: Parameters<typeof plan.edit>[1]) => {
      choose(id);
      plan.edit(id, patch);
    },
  };

  const hasErrors = plan.changed.some(
    (r) => Object.keys(r.issues).length || r.error,
  );
  const external = count ? { target: "_blank", rel: "noopener" } : {};
  return (
    <div className={join("nl-planner", count && "pending")}>
      <div className="intro">
        <div className="heading">
          <h1>Envelopes</h1>
          <span>
            <CalendarDays size={16} />
            {monthLabel(state.months[12])}
          </span>
        </div>
        <div className="head-actions">
          {features.loading ? (
            <SkeletonLine width={132} height={38} />
          ) : (
            plan.canEdit && (
              <>
                <button
                  className="outline"
                  aria-label="Move money"
                  disabled={!plan.rows.some((r) => r.original && !r.missing)}
                  onClick={() => openMoney(null, "transfer")}
                >
                  <ArrowRightLeft size={16} />
                  <span>
                    Move<span className="action-extra"> money</span>
                  </span>
                </button>
                <button
                  className="primary"
                  aria-label="New envelope"
                  onClick={() => setDialog("new")}
                >
                  <Plus size={18} />
                  <span>
                    New<span className="action-extra"> envelope</span>
                  </span>
                </button>
              </>
            )
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                className="outline more"
                aria-label="More envelope options"
              >
                <Ellipsis size={18} />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem asChild>
                <Link href="/new/payday" {...external}>
                  Fund envelopes
                </Link>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link href="/new/budget/manage" {...external}>
                  Manage envelopes
                </Link>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link href="/new/income" {...external}>
                  Income
                </Link>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>Sort envelopes</DropdownMenuLabel>
              <DropdownMenuRadioGroup
                value={prop}
                onValueChange={(val) => setSort([val as SortKey, 1])}
              >
                {sortOptions.map(([id, label]) => (
                  <DropdownMenuRadioItem key={id} value={id}>
                    {label}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
              {prop !== "order" && prop !== "attention" && (
                <DropdownMenuItem onSelect={() => setSort([prop, -dir])}>
                  <ArrowUpDown size={15} />
                  {dir === 1 ? "Sort descending" : "Sort ascending"}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      <ReadOnlyNotice />
      {features.error && (
        <p role="alert" className="plan-problem">
          Envelope permissions couldn’t load.{" "}
          <button
            className="textbtn"
            onClick={() => void features.refreshFeatures()}
          >
            Retry
          </button>
        </p>
      )}
      <Summary {...totals} />
      {plan.error && (
        <p className="plan-problem" role="alert">
          {plan.error}
        </p>
      )}
      {history.error && (
        <p className="plan-problem" role="alert">
          {history.error}{" "}
          <button className="textbtn" onClick={history.retry}>
            Retry
          </button>
        </p>
      )}
      <div className="workspace">
        <section
          className="panel list"
          aria-label="Envelope list"
        >
          <div className="tools">
            <label className="search">
              <Search size={17} />
              <input
                type="search"
                autoComplete="off"
                aria-label="Search envelopes"
                placeholder={desktop ? "Search envelopes" : "Search"}
                value={search}
                ref={searchRef}
                onChange={(ev) => {
                  setSearch(ev.target.value);
                  choose(null);
                }}
              />
              {!search ? (
                <kbd>/</kbd>
              ) : (
                <IconButton
                  icon={X}
                  label="Clear search"
                  onClick={() => {
                    setSearch("");
                    choose(null);
                  }}
                />
              )}
            </label>
            <NativeSelect
              wrapperClassName={join("filter", filter !== "all" && "filtered")}
              aria-label="Filter envelopes"
              value={filter}
              onChange={(ev) => setFilter(ev.target.value)}
            >
              {filters.map(([id, label, fn]) => (
                <option
                  key={id}
                  value={id}
                  disabled={id === "suggested" && !history.data}
                >
                  {label} (
                  {id === "suggested" && !history.data
                    ? "—"
                    : rows.filter(fn).length}
                  )
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="grid grid-head">
            {heading("name", "Envelope")}
            {heading("monthly", "Monthly budget")}
            {heading("average", range + "M avg.")}
            {heading("available", "Available")}
            {heading("delta", "Suggestion")}
            <span />
          </div>
          {shown.map((row, index) => {
            const selectedRow = active?.id === row.id && desktop,
              err = !!row.error || !!Object.keys(row.issues).length;
            const avg = row.analysis?.average ?? null;
            const rate =
              avg == null || avg <= 0 || row.monthly == null
                ? 0
                : !row.monthly
                  ? 100
                  : Math.min(100, (avg * 100) / row.monthly);
            return (
              <div
                key={row.id}
                data-plan-id={row.id}
                data-tour={index === 0 ? "envelope" : undefined}
                className={join(
                  "grid row",
                  selectedRow && "selected",
                  row.dirty && "edited",
                  err && "has-issue",
                )}
                onClick={() => select(row.id)}
              >
                <button
                  aria-current={selectedRow ? "true" : undefined}
                  className="title-cell"
                  aria-label={"Review " + name(row)}
                >
                  <Badge row={row} />
                  <span>
                    {name(row)}
                    {row.dirty && (
                      <i
                        className="change-dot"
                        aria-label={err ? "Needs correction" : "Edited"}
                      />
                    )}
                    {row.category.is_goal ? (
                      <small>Goal</small>
                    ) : (
                      row.draft.purpose !== "monthly_expense" && (
                        <small>
                          {row.draft.purpose === "accumulation"
                            ? "Yearly expense"
                            : "Reserve"}
                        </small>
                      )
                    )}
                  </span>
                </button>
                <MoneyField
                  label={name(row) + " monthly budget"}
                  amount={row.draft.monthly}
                  problem={row.issues.monthly}
                  disabled={!row.planEditable || plan.saving}
                  onFocus={() => {
                    pin({ id: row.id, index });
                    if (desktop) select(row.id, true);
                  }}
                  onBlur={() => pin(null)}
                  onEdit={(monthly) => plan.edit(row.id, { monthly })}
                />
                <div
                  className="spent"
                  title={
                    "Average monthly spending over " +
                    (row.analysis?.count ?? 0) +
                    " complete months"
                  }
                >
                  <span>
                    <small className="mobile-k">{range}M avg. </small>
                    {history.loading ? <SkeletonLine width={48} /> : money(avg)}
                  </span>
                  <div className="track" aria-hidden="true">
                    <span
                      className={
                        row.monthly != null && avg != null && avg > row.monthly
                          ? "above"
                          : ""
                      }
                      style={{ width: rate + "%" }}
                    />
                  </div>
                </div>
                <div className="available">
                  <small className="mobile-k">Available </small>
                  <span className={row.available < 0 ? "negative" : ""}>
                    {money(row.available)}
                  </span>
                  {row.available < 0 && !row.missing && plan.canEdit && (
                    <button
                      type="button"
                      className="cover-link"
                      aria-label={"Cover shortfall for " + name(row)}
                      onClick={(event) => {
                        event.stopPropagation();
                        openMoney(row.id, "adjust");
                      }}
                    >
                      Cover
                    </button>
                  )}
                </div>
                <div className="suggestion">
                  <Signal row={row} failed={!!history.error} />
                </div>
                <ChevronRight className="end" size={16} />
              </div>
            );
          })}
          {!shown.length && (
            <div className="blank" data-tour="envelope">
              <h3>
                {!rows.length
                  ? "No envelopes yet"
                  : filter === "negative" && !search
                    ? "No shortfalls left to cover"
                    : "No matching envelopes"}
              </h3>
              {rows.length ? (
                <button className="textbtn" onClick={clear}>
                  Clear search and filters
                </button>
              ) : (
                plan.canEdit && (
                  <button className="textbtn" onClick={() => setDialog("new")}>
                    Create your first envelope
                  </button>
                )
              )}
            </div>
          )}
          <div className="list-note">
            Suggestions compare your draft with {range} full months of spending,
            or a full year for yearly costs. Available includes money carried
            over.
            <div className="planner-links">
              <Link href="/new/payday" {...external}>
                Fund envelopes
              </Link>
              <Link href="/new/budget/manage" {...external}>
                Manage envelopes
              </Link>
              <Link href="/new/income" {...external}>
                Income
              </Link>
            </div>
          </div>
        </section>
        {active && (desktop || inspecting) && (
          <Panel
            plan={panelPlan}
            {...{
              desktop,
              cycle,
              tab,
              setTab,
              month,
              setMonth,
              range,
              setRange,
              openMoney,
              totals,
              table,
              setTable,
              state,
            }}
            row={active}
            toggleCredits={() =>
              adjust({ ...creditView, [active.id]: !(creditView[active.id] ?? true) })
            }
            close={() => show(false)}
            canCycle={
              shown.length > 0 &&
              (shown.length > 1 || shown[0].id !== active.id)
            }
            revert={() => {
              plan.revert(active.id);
              if (!active.original) {
                choose(null);
                show(false);
                setTab("Overview");
              }
            }}
          />
        )}
      </div>
      {count > 0 && (
        <div className="draftbar" data-tour="envelope-draft">
          <div className="bar-inner">
            <div className="draft-count" role="status">
              {hasErrors ? <TriangleAlert size={17} /> : <i />}
              <b>
                {hasErrors
                  ? "Check your edits"
                  : count + " unsaved change" + (count > 1 ? "s" : "")}
              </b>
            </div>
            <span
              className={join(
                "draft-gap",
                difference != null && difference < 0 ? "negative" : "positive",
              )}
            >
              {difference == null
                ? "Check amounts"
                : gapAmount(difference) +
                  " " +
                  gapTitle(difference).toLowerCase()}
            </span>
            <div className="spacer" />
            <button
              className="quiet discard"
              onClick={() => setDialog("discard")}
            >
              Discard
            </button>
            <button className="primary" onClick={() => setDialog("review")}>
              Review changes
              <ArrowRight size={16} />
            </button>
          </div>
        </div>
      )}
      {popup && (
        <EnvelopeMoneyDialog
          key={popup.categoryId ?? "move"}
          {...popup}
          onClose={closeMoney}
        />
      )}
      {dialog === "new" && (
        <NewEnvelope
          {...{ plan, totals, close }}
          onAdd={(id) => editInPanel(id, "Overview")}
        />
      )}
      {dialog === "review" && (
        <Review
          {...{ plan, totals }}
          close={close}
          open={(id) => editInPanel(id, "Details")}
          discard={() => setDialog("discard")}
        />
      )}
      {dialog === "discard" && (
        <PlannerDialog title="Discard unsaved edits?" close={close}>
          <div className="dialog-body">
            <p>
              Discard your changes to the monthly plan and envelope details?
              Completed transfers and adjustments will stay in place.
            </p>
          </div>
          <div className="actions">
            <button className="outline" onClick={close}>
              Cancel
            </button>
            <button
              className="primary destructive"
              onClick={() => {
                plan.discard();
                close();
                clear();
                show(false);
              }}
            >
              Discard edits
            </button>
          </div>
        </PlannerDialog>
      )}
    </div>
  );
}
