import { useLayoutEffect, useRef } from "react";
import {
  ChevronLeft,
  ChevronRight,
  ChartColumn,
  ReceiptText,
  PenLine,
  TriangleAlert,
  Undo2,
} from "lucide-react";
import { envelopePurposes } from "@/lib/budget-setup";
import type { HistoryRange } from "@/lib/envelope-planning-history";
import type { EnvelopeTab } from "@/lib/envelope-navigation";
import type { EnvelopePlan } from "../use-envelope-plan";
import {
  PlannerDialog,
  Totals,
  Badge,
  IconButton,
  name,
  type TotalsProps,
  type Row,
} from "./shared";
import { Activity, Recommendation, type HistoryState } from "./spending";
import { Editor, RowProblem } from "./editor";

const tabs = ["Overview", "Activity", "Details"] as const;
export type View = (typeof tabs)[number];
export function Panel({
  row,
  plan,
  desktop,
  close,
  cycle,
  canCycle,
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
  toggleCredits,
  state,
  revert,
}: {
  row: Row;
  plan: EnvelopePlan;
  desktop: boolean;
  close: () => void;
  cycle: (n: number) => void;
  canCycle: boolean;
  tab: View;
  setTab: (t: View) => void;
  month: number;
  setMonth: (m: number) => void;
  range: HistoryRange;
  setRange: (r: HistoryRange) => void;
  openMoney: (id: number, tab: EnvelopeTab) => void;
  totals: TotalsProps;
  table: boolean;
  setTable: (t: boolean) => void;
  toggleCredits: () => void;
  state: HistoryState;
  revert: () => void;
}) {
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (body.current) body.current.scrollTop = 0;
  }, [tab, row.id]);
  const openMonth = (n: number) => {
    setTab("Activity");
    setMonth(n);
  };
  const navigation = (
    <div className="tabs" role="group" aria-label="Envelope views">
      {tabs.map((t) => {
        const Icon =
          t === "Overview"
            ? ChartColumn
            : t === "Activity"
              ? ReceiptText
              : PenLine;
        const warning =
          t === "Details" && (Object.keys(row.issues).length > 0 || row.error);
        return (
          <button
            type="button"
            key={t}
            aria-pressed={tab === t}
            onClick={() => {
              if (t === "Activity" && tab !== t) {
                const latest =
                  row.analysis?.history.findLastIndex(
                    (m) => m != null && m.length > 0,
                  ) ?? -1;
                setMonth(latest >= 0 ? latest : 12);
              }
              setTab(t);
            }}
          >
            {!desktop && !warning && <Icon size={16} aria-hidden />}
            {t}
            {warning && <TriangleAlert size={14} />}
          </button>
        );
      })}
    </div>
  );
  const panel = (
    <aside className="panel info" aria-label={"Review " + name(row)}>
      <div className="side-title">
        <Badge row={row} />
        <div className="side-name">
          <h2 title={name(row)}>{name(row)}</h2>
          {desktop ? (
            <span>
              {row.category.is_goal
                ? "Linked to a goal"
                : envelopePurposes.find((p) => p.value === row.draft.purpose)
                    ?.label}
            </span>
          ) : (
            row.dirty && (
              <i
                className="change-dot"
                role="img"
                aria-label="Draft kept on this page"
                title="Draft kept on this page"
              />
            )
          )}
        </div>
        <div className="stepper">
          <IconButton
            label="Previous envelope"
            icon={ChevronLeft}
            disabled={!canCycle}
            onClick={() => cycle(-1)}
          />
          <IconButton
            label="Next envelope"
            icon={ChevronRight}
            disabled={!canCycle}
            onClick={() => cycle(1)}
          />
        </div>
        {!desktop && (
          <button
            type="button"
            className="finish-envelope"
            title="Close envelope"
            onClick={close}
          >
            Done
          </button>
        )}
      </div>
      {desktop && navigation}
      <div className="panelbody" ref={body}>
        <RowProblem row={row} plan={plan} />
        {tab === "Overview" && (
          <Recommendation
            {...{
              row,
              plan,
              range,
              setRange,
              openMonth,
              table,
              setTable,
              desktop,
              toggleCredits,
              state,
            }}
            balance={() => openMoney(row.id, "adjust")}
          />
        )}
        {tab === "Activity" && (
          <Activity
            {...{ row, month, setMonth, state }}
            ledger={() => openMoney(row.id, "activity")}
          />
        )}
        {tab === "Details" && (
          <div className="inside">
            {row.category.is_goal && (
              <p className="hint">
                Manage this contribution in{" "}
                <a href="/new/goals" target="_blank" rel="noopener">
                  Goals &amp; buffer ↗
                </a>
                .
              </p>
            )}
            <Editor
              draft={row.draft}
              row={row}
              plan={plan}
              issues={row.issues}
              edit={(patch) => plan.edit(row.id, patch)}
            />
            {row.dirty && (
              <button
                className="textbtn undo"
                disabled={plan.saving}
                onClick={revert}
              >
                <Undo2 size={15} />
                {row.original
                  ? "Undo edits to this envelope"
                  : "Remove new envelope"}
              </button>
            )}
          </div>
        )}
        <Totals {...totals} />
      </div>
      {!desktop && navigation}
    </aside>
  );
  return desktop ? (
    panel
  ) : (
    <PlannerDialog title={name(row)} close={close} sheet>
      {panel}
    </PlannerDialog>
  );
}
