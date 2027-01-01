"use client";
import { useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ArrowRight, Pencil, WandSparkles } from "lucide-react";
import { toast } from "sonner";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { DateRangeFilter } from "@/components/ui/date-range-filter";
import { formatLocalDate, parseLocalDate } from "@/lib/date-utils";
import type { TagRow } from "@/lib/db/tag-pages";
import { addUp, barLabel, busiestStretch, costOverTime, dateSpan, entriesFor, withoutTag, within, type TagCost, type TagEntry } from "@/lib/tag-costs";
import { allTags } from "@/lib/split-tags";
import { daysBetween } from "@/lib/recurring-charges/schedule";
import { useBudget } from "../budget-context";
import { ReadOnlyNotice } from "../common";
import { SkeletonRows } from "../skeleton-sections";
import { useSaving } from "../subscriptions/data";
import { useDays, usePeriod, useTags } from "./data";
import { TagEditor, TagMenu } from "./dialogs";
import { Back, Bar, CheckAll, count, dollars, listOf, TagDot } from "./parts";
import { RuleEditor, RuleRow } from "./rules";

export function TagDetail() {
  const { tags } = useTags();
  const { id } = useParams<{ id: string }>();
  const { withPeriod } = usePeriod();
  const tag = tags.find((item) => String(item.id) === id);
  return (
    <>
      <Back href={withPeriod("/new/tags")} />
      {tag ? (
        <Detail tag={tag} />
      ) : (
        <section className="nl-panel">
          <h2>We can’t find this tag</h2>
          <p>It may have been deleted, or merged into another one.</p>
          <Link className="nl-primary" href="/new/tags">See all your tags</Link>
        </section>
      )}
    </>
  );
}

function Detail({ tag }: { tag: TagRow }) {
  const { transactions } = useTags();
  const { canEdit } = useBudget();
  const router = useRouter();
  const { start, end, filter, clear, withPeriod } = usePeriod();
  const [editing, setEditing] = useState(false);
  const [envelope, setEnvelope] = useState<number | null>();
  const everything = entriesFor(transactions, [tag.id]);
  const entries = entriesFor(within(transactions, start, end), [tag.id]);
  const cost = addUp(entries);
  const stretch = busiestStretch(everything);
  return (
    <>
      <div className="nl-page-heading">
        <div>
          <p className="nl-eyebrow">Tag</p>
          <h1 className="nl-tags-title"><TagDot color={tag.color} />{tag.name}</h1>
          {tag.description && <p>{tag.description}</p>}
        </div>
        <div className="nl-page-actions">
          {canEdit && <button type="button" className="nl-secondary" onClick={() => setEditing(true)}><Pencil size={15} aria-hidden="true" /> Edit</button>}
          <TagMenu tag={tag} compare={withPeriod(`/new/tags/compare?tags=${tag.id}`)} leave={(into) => router.replace(into ? `/new/tags/${into}` : "/new/tags")}>
            <DropdownMenuItem onSelect={() => router.push(withPeriod(`/new/transactions?tags=${tag.id}`))}>See them in Transactions</DropdownMenuItem>
          </TagMenu>
        </div>
      </div>
      <ReadOnlyNotice />
      {!!everything.length && <div className="nl-toolbar">{filter}</div>}
      {!!everything.length && !entries.length && (
        <p className="nl-notice">This tag wasn’t used on those dates. <button type="button" className="nl-secondary" onClick={clear}>Show all dates</button></p>
      )}
      <div className="nl-tags-detail">
        {!!entries.length && <Cost cost={cost} entries={entries} color={tag.color} />}
        {!everything.length && (
          <section className="nl-panel">
            <h2>Nothing has this tag yet</h2>
            <p>{canEdit ? "Pick some dates and check off what belongs, or add the tag to a transaction while you’re editing it." : "Once somebody adds it to some transactions, you’ll see what they cost here."}</p>
            {canEdit && <Link className="nl-secondary" href="/new/transactions">Go to Transactions <ArrowRight size={16} aria-hidden="true" /></Link>}
          </section>
        )}
        <aside className="nl-tags-stack">
          {canEdit && (stretch || !everything.length) && <Missed key={stretch ? "trip" : "start"} tag={tag} stretch={stretch} />}
          <OwnRules tag={tag} />
        </aside>
        {!!entries.length && (
          <div className="nl-tags-stack">
            <Envelopes cost={cost} color={tag.color} chosen={envelope} choose={(id) => setEnvelope(id === envelope ? undefined : id)} />
            <Purchases tag={tag} entries={entries} envelope={envelope} clear={() => setEnvelope(undefined)} />
          </div>
        )}
      </div>
      {editing && <TagEditor tag={tag} close={() => setEditing(false)} />}
    </>
  );
}

function Cost({ cost, entries, color }: { cost: TagCost; entries: TagEntry[]; color?: string | null }) {
  const stretch = busiestStretch(entries);
  const { unit, bars } = costOverTime(entries);
  const highest = Math.max(...bars.map(({ cents }) => cents));
  // Whether anything was booked or bought outside the main days.
  const around = stretch && (stretch.start !== cost.first || stretch.end !== cost.last);
  return (
    <section className="nl-panel nl-tags-total">
      <div>
        <p>{cost.cost < 0 ? "It brought in" : "It cost"}</p>
        <strong>{dollars(Math.abs(cost.cost))}</strong>
        {!!cost.back && !!cost.spent && <small>{dollars(cost.spent)} spent, {dollars(cost.back)} back</small>}
      </div>
      <dl>
        <div><dt>When</dt><dd>{stretch ? dateSpan(stretch.start, stretch.end) : dateSpan(cost.first!, cost.last!)}</dd></div>
        {around && <div><dt>First and last payment</dt><dd>{dateSpan(cost.first!, cost.last!)}</dd></div>}
        <div><dt>Transactions</dt><dd>{cost.count.toLocaleString("en-US")}</dd></div>
        {stretch && cost.cost > 0 && <div><dt>Per day, all of it</dt><dd>{dollars(Math.round(cost.cost / stretch.days))} over {stretch.days} days</dd></div>}
      </dl>
      {bars.length > 1 && highest > 0 && (
        <figure className="nl-tags-time">
          <figcaption>Spending by {unit}</figcaption>
          <ol aria-label={`Spending by ${unit}`}>
            {bars.map(({ key, cents }) => (
              <li key={key} data-most={cents === highest || undefined} tabIndex={cents ? 0 : undefined}>
                <span className="nl-tags-tip">{barLabel(key, unit)}<b>{cents < 0 ? `+${dollars(-cents)}` : dollars(cents)}</b></span>
                <span className="nl-tags-column" style={{ height: `${Math.max(0, (cents / highest) * 100)}%`, background: color || undefined }} />
              </li>
            ))}
          </ol>
          <p><span>{barLabel(bars[0].key, unit)}</span><span>{barLabel(bars.at(-1)!.key, unit)}</span></p>
        </figure>
      )}
    </section>
  );
}

function Envelopes({ cost, color, chosen, choose }: { cost: TagCost; color?: string | null; chosen?: number | null; choose: (id: number | null) => void }) {
  const { envelopeName } = useTags();
  const highest = cost.envelopes[0]?.cents ?? 0;
  return (
    <section className="nl-panel">
      <h2>Which envelopes paid</h2>
      <ul className="nl-tags-envelopes">
        {cost.envelopes.map(({ id, cents }) => (
          <li key={id}>
            <button type="button" aria-pressed={chosen === id} onClick={() => choose(id)}>
              <span>{envelopeName(id)}</span>
              <small>{cost.cost > 0 && cents > 0 ? `${Math.round((cents / cost.cost) * 100) || "<1"}%` : ""}</small>
              <strong>{cents < 0 ? `+${dollars(-cents)}` : dollars(cents)}</strong>
              <Bar cents={cents} of={highest} color={color} />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

const rowsShown = 10;
function Purchases({ tag, entries, envelope, clear }: { tag: TagRow; entries: TagEntry[]; envelope?: number | null; clear: () => void }) {
  const { envelopeName, tags } = useTags();
  const [all, setAll] = useState(false);
  const part = (entry: TagEntry) => (envelope === undefined ? entry.cents : entry.envelopes.find(({ id }) => id === envelope)?.cents ?? 0);
  const shown = entries.filter((entry) => envelope === undefined || entry.envelopes.some(({ id }) => id === envelope))
    .sort((a, b) => b.transaction.date.localeCompare(a.transaction.date) || b.transaction.id - a.transaction.id);
  return (
    <section className="nl-panel">
      <div className="nl-section-title">
        <h2>{envelope === undefined ? "What’s in it" : `From ${envelopeName(envelope)}`}</h2>
        {envelope !== undefined && <button type="button" className="nl-secondary" onClick={clear}>Show every envelope</button>}
      </div>
      <ul className="nl-tags-purchases">
        {(all ? shown : shown.slice(0, rowsShown)).map((entry) => {
          const { transaction } = entry;
          const cents = part(entry);
          const whole = Math.round(transaction.total_amount * 100);
          const others = allTags(transaction).flatMap(({ id }) => (id === tag.id ? [] : tags.filter((other) => other.id === id)));
          return (
            <li key={transaction.id}>
              <Link href={`/new/transactions?tags=${tag.id}&transaction=${transaction.id}`}>
                <span>
                  <strong>{transaction.name}</strong>
                  <small>{[dateSpan(transaction.date, transaction.date), listOf(entry.envelopes.map(({ id }) => envelopeName(id)))].filter(Boolean).join(" · ")}</small>
                  {!!others.length && <small>Also tagged {listOf(others.map(({ name }) => name))}</small>}
                </span>
                <span>
                  <strong>{cents < 0 ? `+${dollars(-cents)}` : dollars(cents)}</strong>
                  {Math.abs(cents) !== whole && <small>of {dollars(whole)}</small>}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
      {shown.length > rowsShown && <button type="button" className="nl-secondary" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${shown.length}`}</button>}
    </section>
  );
}

const missedShown = 8;
/** Spending from the same days that doesn't have the tag. Without a stretch, somebody picks the days to start from. */
function Missed({ tag, stretch }: { tag: TagRow; stretch: { start: string; end: string } | null }) {
  const { envelopes, envelopeName, save } = useTags();
  const [range, setRange] = useState<{ start: string | null; end: string | null }>(stretch ?? { start: null, end: null });
  const [picked, setPicked] = useState<number[]>([]);
  const [all, setAll] = useState(false);
  const [saving, run] = useSaving();
  const tooLong = !!range.start && !!range.end && daysBetween(range.start, range.end) > 400;
  const backward = !!range.start && !!range.end && range.start > range.end;
  const ready = !!range.start && !!range.end && !tooLong && !backward;
  const { data, error, retry } = useDays(ready ? range.start : null, ready ? range.end : null);
  const others = data && withoutTag(data, tag.id, new Set(envelopes.filter((envelope) => envelope.is_system || envelope.is_buffer).map(({ id }) => id)));
  const chosen = others?.filter(({ id }) => picked.includes(id)) ?? [];
  async function add() {
    const ids = chosen.map(({ id }) => id);
    await save({ do: "tag", id: tag.id, transactions: ids, on: true });
    setPicked([]);
    toast.success(`${count(ids.length, "transaction")} added to “${tag.name}”.`, {
      action: { label: "Undo", onClick: () => void save({ do: "tag", id: tag.id, transactions: ids, on: false }).catch(() => toast.error("That didn’t save. Please try again.")) },
    });
  }
  return (
    <section className="nl-panel nl-tags-missed">
      <h2>{stretch ? "Did we miss any?" : "Add some by date"}</h2>
      <p>{stretch ? "Other spending from the same days. Check anything that was part of it." : "When was it? We’ll list what you spent on those days."}</p>
      <DateRangeFilter
        emptyLabel="Pick the dates"
        start={parseLocalDate(range.start || "") || undefined}
        end={parseLocalDate(range.end || "") || undefined}
        onChange={(start, end) => { setRange({ start: formatLocalDate(start) || null, end: formatLocalDate(end) || null }); setPicked([]); }}
      />
      {tooLong && <p className="nl-setup-help" role="alert">Pick a year or less.</p>}
      {backward && <p className="nl-setup-help" role="alert">The start date is after the end date.</p>}
      {ready && error && !data && <p role="alert">We couldn’t load these. <button type="button" className="nl-secondary" onClick={retry}>Try again</button></p>}
      {ready && !data && !error && <SkeletonRows kind="activity" count={4} label="Loading other spending from these days" />}
      {others && !others.length && <p className="nl-setup-help">{data!.length ? "Everything you spent on those days already has this tag." : "There’s no spending on those days."}</p>}
      {!!others?.length && (
        <>
          <ul>
            {(all ? others : others.slice(0, missedShown)).map((transaction) => (
              <li key={transaction.id}>
                <label className="nl-tags-check">
                  <input type="checkbox" checked={picked.includes(transaction.id)} disabled={saving} onChange={(event) => setPicked(event.target.checked ? [...picked, transaction.id] : picked.filter((id) => id !== transaction.id))} />
                  <span><strong>{transaction.name}</strong><small>{[dateSpan(transaction.date, transaction.date).replace(/, \d{4}$/, ""), listOf(transaction.splits.map(({ category_id }) => envelopeName(category_id)))].filter(Boolean).join(" · ")}</small></span>
                  <strong>{dollars(Math.round(transaction.total_amount * 100))}</strong>
                </label>
              </li>
            ))}
          </ul>
          {others.length > missedShown && <button type="button" className="nl-tags-link" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${others.length}`}</button>}
          {others.length > 1 && <CheckAll checked={chosen.length === others.length} some={!!chosen.length} onChange={(checked) => setPicked(checked ? others.map(({ id }) => id) : [])}>Check all {others.length}</CheckAll>}
          <button type="button" className="nl-primary" disabled={!chosen.length || saving} aria-busy={saving} onClick={() => void run(add)}>
            {saving ? "Adding…" : chosen.length ? `Add ${chosen.length} to this tag` : "Add to this tag"}
          </button>
        </>
      )}
    </section>
  );
}

function OwnRules({ tag }: { tag: TagRow }) {
  const { rules } = useTags();
  const { canEdit } = useBudget();
  const [adding, setAdding] = useState(false);
  const own = rules.filter((rule) => rule.tag_id === tag.id);
  return (
    <section className="nl-panel">
      <h2>Automatic tagging</h2>
      {own.length ? <ul className="nl-tags-rules" data-compact>{own.map((rule) => <RuleRow key={rule.id} rule={rule} compact />)}</ul> : <p>No rule adds this tag for you.</p>}
      {canEdit && <button type="button" className="nl-secondary" onClick={() => setAdding(true)}><WandSparkles size={15} aria-hidden="true" /> New rule</button>}
      {adding && <RuleEditor tag={tag.id} close={() => setAdding(false)} />}
    </section>
  );
}
