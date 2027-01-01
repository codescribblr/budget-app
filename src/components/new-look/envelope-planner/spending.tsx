import { useState } from "react";
import {
  ChartColumn,
  ChevronLeft,
  ChevronRight,
  Lightbulb,
  Table2,
  ArrowRight,
  ReceiptText,
} from "lucide-react";
import { cents, parseMoney } from "@/lib/new-look";
import type {
  EnvelopeAnalysis,
  HistoryRange,
} from "@/lib/envelope-planning-history";
import type { EnvelopePlan } from "../use-envelope-plan";
import { NativeSelect } from "../native-select";
import { SkeletonChart, SkeletonRegion } from "../skeleton-sections";
import { SkeletonLine } from "../home-skeleton";
import {
  money,
  monthLabel,
  join,
  name,
  IconButton,
  MoneyField,
  type Row,
} from "./shared";

type ReportProps = {
  e: EnvelopeAnalysis;
  months: string[];
  openMonth: (i: number) => void;
};
function Trend({ e, months, openMonth }: ReportProps) {
  const [hover, setHover] = useState<number | null>(null);
  const values = e.series,
    n = values.length,
    offset = 12 - n;
  const amounts = values.map((v) => v ?? 0);
  const min = Math.min(0, ...amounts),
    max = Math.max(1, ...amounts, e.plan || 0);
  const base = 10 ** Math.floor(Math.log10(max / 3));
  const step =
    ([1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 7, 8, 9, 10].find(
      (x) => x * base >= max / 3,
    ) ?? 10) * base;
  const low = min < 0 ? Math.floor(min / step) * step : 0;
  const limit = 3 * step - low;
  const scale = (v: number) => ((v - low) / limit) * 100 + "%";
  const ticks =
    low < 0
      ? Math.abs(low) > step * 6
        ? [low, low / 2, 0, step * 3]
        : [low, 0, step * 1.5, step * 3]
      : [0, step, 2 * step, 3 * step];
  const axis = (v: number) =>
    Math.abs(v) >= 1000
      ? new Intl.NumberFormat("en-US", {
          notation: "compact",
          style: "currency",
          currency: "USD",
          maximumFractionDigits: 1,
        }).format(v)
      : money(v);
  const labels = ticks.filter(
    (t, i) => !i || (t - ticks[i - 1]) / limit > 0.135,
  );
  return (
    <div className="chart">
      <div className="plot">
        {labels.map((t) => (
          <div key={t} className="gridline" style={{ bottom: scale(t) }}>
            <span>{axis(t)}</span>
          </div>
        ))}
        <div className="bars">
          {values.map((v, i) => {
            const m = offset + i,
              label = monthLabel(months[m]),
              diff =
                e.plan == null || v === null
                  ? null
                  : (cents(v) - cents(e.plan)) / 100;
            const gap =
              diff == null
                ? ""
                : diff === 0
                  ? "On budget"
                  : money(Math.abs(diff)) + (diff > 0 ? " over" : " under");
            const desc =
              label +
              " · " +
              (v == null ? "No history" : money(v) + " spent " + gap);
            return (
              <button
                type="button"
                key={m}
                aria-label={desc}
                disabled={v == null}
                className="column"
                onPointerMove={(ev) => {
                  if (ev.pointerType === "mouse") setHover(i);
                }}
                onPointerLeave={() => setHover(null)}
                onFocus={(ev) => {
                  if (ev.currentTarget.matches(":focus-visible")) setHover(i);
                }}
                onBlur={() => setHover(null)}
                onClick={() => openMonth(m)}
              >
                <span
                  className={join(
                    "bar",
                    diff != null && diff > 0 && "above",
                    v == null && "miss",
                    v != null && v < 0 && "below-zero",
                  )}
                  style={{
                    position: "absolute",
                    bottom: scale(Math.min(v || 0, 0)),
                    height:
                      v == null ? "2px" : (Math.abs(v) / limit) * 100 + "%",
                  }}
                />
                <span className="tick">
                  {monthLabel(months[m], "short", false).slice(
                    0,
                    n === 12 ? 1 : 3,
                  )}
                </span>
                {hover === i && (
                  <span
                    className={
                      "tip " +
                      (i / n < 0.23
                        ? "near-left"
                        : i / n > 0.7
                          ? "near-right"
                          : "")
                    }
                  >
                    <b>{label}</b>
                    {money(v)} spent
                    <br />
                    {gap}
                  </span>
                )}
              </button>
            );
          })}
        </div>
        {e.plan != null && (
          <div className="baseline" style={{ bottom: scale(e.plan) }} />
        )}
      </div>
      <div className="legend">
        <span>
          <i />
          Within budget
        </span>
        <span>
          <i className="above" />
          Over budget
        </span>
        <span>
          <i />
          {money(e.plan)} plan
        </span>
      </div>
    </div>
  );
}
function MonthTable({ e, months, openMonth }: ReportProps) {
  return (
    <div className="report-table">
      <div>
        <span>Month</span>
        <span>Spent</span>
        <span>vs. {money(e.plan)}</span>
      </div>
      {e.series
        .map((v, i) => {
          const m = 12 - e.series.length + i,
            diff =
              v == null || e.plan == null
                ? null
                : (cents(v) - cents(e.plan)) / 100;
          return (
            <button key={m} disabled={v == null} onClick={() => openMonth(m)}>
              <span>{monthLabel(months[m], "short")}</span>
              <span>{money(v)}</span>
              <span
                className={diff != null && diff > 0 ? "negative" : "positive"}
              >
                {diff == null
                  ? "—"
                  : diff === 0
                    ? "On budget"
                    : money(Math.abs(diff)) + (diff > 0 ? " over" : " under")}
              </span>
              <ChevronRight size={13} />
            </button>
          );
        })
        .reverse()}
    </div>
  );
}

export type HistoryState = {
  months: string[];
  failure: string | null;
  retry: () => void;
};
function Unavailable({ state }: { state: HistoryState }) {
  return state.failure ? (
    <div className="blank" role="alert">
      Spending history couldn’t load.
      <button type="button" className="textbtn" onClick={state.retry}>
        Retry
      </button>
    </div>
  ) : (
    <SkeletonRegion label="Loading spending history">
      <SkeletonLine height={73} />
      <SkeletonChart title="Spending history" />
    </SkeletonRegion>
  );
}
export function Recommendation({
  row,
  plan,
  range,
  setRange,
  openMonth,
  table,
  setTable,
  desktop,
  toggleCredits,
  balance,
  state,
}: {
  row: Row;
  plan: EnvelopePlan;
  range: HistoryRange;
  setRange: (r: HistoryRange) => void;
  openMonth: (m: number) => void;
  table: boolean;
  setTable: (table: boolean) => void;
  desktop: boolean;
  toggleCredits: () => void;
  balance: () => void;
  state: HistoryState;
}) {
  const { analysis: e, draft } = row;
  const recTitle = !e
    ? ""
    : e.rec === "none"
      ? e.reason
      : e.rec === "hold"
        ? "Hold at " + money(e.plan)
        : (e.rec === "up" ? "Increase" : "Decrease") +
          " by " +
          money(Math.abs(e.delta ?? 0));
  const amountField = (
    <>
      <div className="inline-edit">
        <div>
          <b>Monthly budget</b>
          {draft.purpose === "accumulation" && (
            <small>{money(parseMoney(draft.annual))} per year</small>
          )}
          {draft.purpose === "target_balance" && (
            <small>{money(parseMoney(draft.target))} target</small>
          )}
        </div>
        <MoneyField
          label={name(row) + " monthly budget in overview"}
          amount={draft.monthly}
          disabled={!row.planEditable || plan.saving}
          problem={row.issues.monthly}
          onEdit={(monthly) => plan.edit(row.id, { monthly })}
        />
      </div>
      {row.issues.monthly && (
        <p role="alert" className="negative hint">
          {row.issues.monthly}
        </p>
      )}
    </>
  );
  const report = { months: state.months, openMonth };
  return (
    <div className="inside overview">
      {!desktop && amountField}
      {!e ? (
        <Unavailable state={state} />
      ) : (
        <>
          <section className={join("recommend", e.rec === "none" && "natural")}>
            <div className="rec-title">
              <Lightbulb size={18} />
              <b>{recTitle}</b>
              {!!e.delta && e.suggestion !== null && row.planEditable && (
                <button
                  className="primary small"
                  disabled={plan.saving}
                  onClick={() =>
                    plan.edit(row.id, { monthly: String(e.suggestion) })
                  }
                >
                  Use {money(e.suggestion)}
                </button>
              )}
            </div>
            <p>{e.why}</p>
            {e.periodCredits > 0 && (
              <label className="credit-option">
                <input
                  type="checkbox"
                  checked={e.net}
                  onChange={toggleCredits}
                />
                <span>
                  Subtract credits{" "}
                  <span>
                    ({money(e.periodCredits)} in {e.period} mo.)
                  </span>
                </span>
              </label>
            )}
          </section>
          <div className="report-heading">
            <h3>Spending history</h3>
            <div
              className="segmented"
              role="group"
              aria-label="Full months to compare"
            >
              {([3, 6, 12] as const).map((n) => (
                <button
                  key={n}
                  aria-label={"Last " + n + " full months"}
                  aria-pressed={n === range}
                  onClick={() => setRange(n)}
                >
                  {n === 12 ? "1Y" : n + "M"}
                </button>
              ))}
            </div>
            <IconButton
              disabled={!e.count}
              label={table ? "Show chart" : "Show monthly amounts"}
              icon={table ? ChartColumn : Table2}
              onClick={() => setTable(!table)}
            />
          </div>
          {e.count ? (
            <>
              <p className="coverage">
                {monthLabel(state.months[12 - range], "short")} –{" "}
                {monthLabel(state.months[11], "short")}
                {e.count < range && " · " + e.count + " complete months"}
              </p>
              {table ? (
                <MonthTable e={e} {...report} />
              ) : (
                <Trend key={row.id + "-" + range} e={e} {...report} />
              )}
              <div className="insights">
                <div>
                  <span>Avg. spent</span>
                  <b>{money(e.average)}</b>
                </div>
                <div>
                  <span>Over budget</span>
                  <b>
                    {e.plan == null ? "—" : e.over + " of " + e.count + " mo."}
                  </b>
                </div>
                <div>
                  <span>
                    {e.variance === 0 || e.variance == null
                      ? "Net difference"
                      : e.variance > 0
                        ? "Net over"
                        : "Net under"}
                  </span>
                  <b
                    className={
                      e.variance == null
                        ? ""
                        : e.variance > 0
                          ? "negative"
                          : e.variance < 0
                            ? "positive"
                            : ""
                    }
                  >
                    {e.variance == null ? "—" : money(Math.abs(e.variance))}
                  </b>
                </div>
              </div>
            </>
          ) : (
            <div className="blank">
              <ChartColumn size={24} />
              <h3>No complete months yet</h3>
              <p>Check Activity for individual entries.</p>
            </div>
          )}
        </>
      )}
      {desktop && amountField}
      {row.original && !row.missing && (
        <div className="balance-action">
          <span>
            Available{" "}
            <b className={row.available < 0 ? "negative" : ""}>
              {money(row.available)}
            </b>
          </span>
          {plan.canEdit && (
            <button className="textbtn" onClick={balance}>
              {row.available < 0 ? "Cover shortfall" : "Adjust balance"}{" "}
              <ArrowRight size={15} />
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function Activity({
  row,
  month,
  setMonth,
  state,
  ledger,
}: {
  row: Row;
  month: number;
  setMonth: (month: number) => void;
  state: HistoryState;
  ledger: () => void;
}) {
  const { analysis: e, available, funded } = row;
  const { months } = state;
  if (!e) return <Unavailable state={state} />;
  const transactions = e.history[month] ?? [],
    amount = e.historyTotals[month];
  const diff =
    e.plan == null || amount == null
      ? null
      : (cents(e.plan) - cents(amount)) / 100;
  const current = month === 12;
  const first = e.history.findIndex((arr) => arr != null);
  return (
    <div className="inside activity">
      <div className="picker">
        <IconButton
          label="Previous month"
          icon={ChevronLeft}
          disabled={month <= Math.max(0, first)}
          onClick={() => setMonth(month - 1)}
        />
        <NativeSelect
          aria-label="Activity month"
          value={month}
          onChange={(ev) => setMonth(+ev.target.value)}
        >
          {months
            .map(
              (m, i) =>
                (e.history[i] || i === 12 || i === month) && (
                  <option key={i} value={i}>
                    {monthLabel(m)}
                  </option>
                ),
            )
            .reverse()}
        </NativeSelect>
        <IconButton
          label="Next month"
          icon={ChevronRight}
          disabled={current}
          onClick={() => setMonth(month + 1)}
        />
      </div>
      <dl className="cash">
        {current && (
          <div>
            <dt>Funded this month</dt>
            <dd>{money(funded)}</dd>
          </div>
        )}
        {e.credits[month] > 0 && (
          <>
            <div>
              <dt>Purchases</dt>
              <dd>{money(e.costs[month])}</dd>
            </div>
            <div>
              <dt>Credits {e.net ? "subtracted" : "excluded"}</dt>
              <dd>{money(e.credits[month])}</dd>
            </div>
          </>
        )}
        <div>
          <dt>
            {e.net ? "Net spent" : "Spent"} in{" "}
            {monthLabel(months[month], "long", false)}
          </dt>
          <dd>{money(amount)}</dd>
        </div>
        <div>
          <dt>Compared with {money(e.plan)} plan</dt>
          <dd className={diff != null && diff < 0 ? "negative" : "positive"}>
            {diff == null
              ? "—"
              : diff === 0
                ? "On budget"
                : money(Math.abs(diff)) + (diff < 0 ? " over" : " under")}
          </dd>
        </div>
        {current && (
          <div>
            <dt>Available now</dt>
            <dd className={available < 0 ? "negative" : ""}>
              {money(available)}
            </dd>
          </div>
        )}
      </dl>
      {row.original && !row.missing && (
        <button className="textbtn latest" onClick={ledger}>
          All activity, moves and adjustments <ArrowRight size={14} />
        </button>
      )}
      <h3>
        Transactions <span className="muted">({transactions.length})</span>
      </h3>
      <div className="transactions">
        {transactions.map((t) => (
          <div key={t.id}>
            <span>
              {monthLabel(months[month], "short", false)} {t.date}
            </span>
            <div>
              <b>{t.label}</b>
              <small>{t.kind === "credit" ? "Credit" : "Purchase"}</small>
            </div>
            <b className={t.amount > 0 ? "positive" : ""}>
              {t.amount > 0 ? "+" : ""}
              {money(t.amount)}
            </b>
          </div>
        ))}
        {!transactions.length && (
          <div className="blank">
            <ReceiptText size={24} />
            No entries this month.
          </div>
        )}
      </div>
      {!current && (
        <button className="textbtn" onClick={() => setMonth(12)}>
          View {monthLabel(months[12])} <ArrowRight size={14} />
        </button>
      )}
    </div>
  );
}
