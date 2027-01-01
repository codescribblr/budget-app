"use client";
import { useState } from "react";
import Link from "next/link";
import { Plus, Search, Tags as TagsIcon, WandSparkles } from "lucide-react";
import type { TagRow } from "@/lib/db/tag-pages";
import { compareTags, dateSpan, within, type TagCost } from "@/lib/tag-costs";
import { useBudget } from "../budget-context";
import { PageHeading, ReadOnlyNotice } from "../common";
import { NativeSelect } from "../native-select";
import { useLinkedAction } from "../use-linked-action";
import { usePeriod, useTags } from "./data";
import { TagEditor, TagMenu } from "./dialogs";
import { Bar, count, dollars, listOf, TagName } from "./parts";

type Used = { tag: TagRow; cost: TagCost };
const sorts = {
  recent: { label: "Most recent", compare: (a: Used, b: Used) => b.cost.last!.localeCompare(a.cost.last!) },
  cost: { label: "Cost most", compare: (a: Used, b: Used) => b.cost.cost - a.cost.cost },
  name: { label: "Name", compare: () => 0 },
};

export function Tags() {
  const { tags } = useTags();
  const { canEdit } = useBudget();
  const [adding, setAdding] = useState(false);
  useLinkedAction(canEdit, (action) => { if (action === "new") setAdding(true); });
  return (
    <>
      <PageHeading eyebrow="What it was for" title="Tags" description="See what a trip, project or event really cost, no matter which envelopes paid for it.">
        <div className="nl-page-actions">
          <Link className="nl-secondary" href="/new/tags/rules"><WandSparkles size={16} aria-hidden="true" /> Automatic tagging</Link>
          {tags.length > 1 && <Link className="nl-secondary" href="/new/tags/compare">Compare</Link>}
          {canEdit && <button type="button" className="nl-primary" onClick={() => setAdding(true)}><Plus size={16} aria-hidden="true" /> New tag</button>}
        </div>
      </PageHeading>
      <ReadOnlyNotice />
      {tags.length ? <Everything /> : <NoTags add={canEdit ? () => setAdding(true) : undefined} />}
      {adding && <TagEditor close={() => setAdding(false)} />}
    </>
  );
}

const NoTags = ({ add }: { add?: () => void }) => (
  <section className="nl-panel nl-tags-none">
    <TagsIcon size={28} aria-hidden="true" />
    <h2>{add ? "Make a tag for something you’d like to add up" : "This budget doesn’t have any tags yet"}</h2>
    <p>An envelope says what kind of spending it was. A tag says what it was for. Tag the flights, the gas and the dinners from one trip, and you’ll see what the whole trip cost.</p>
    {add && <button type="button" className="nl-primary" onClick={add}><Plus size={16} aria-hidden="true" /> Make your first tag</button>}
  </section>
);

function Everything() {
  const { tags, transactions } = useTags();
  const { start, end, filter, clear, withPeriod } = usePeriod();
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<keyof typeof sorts>("recent");
  const { costs, together, shared } = compareTags(within(transactions, start, end), tags.map(({ id }) => id));
  const found = tags.filter(({ name }) => name.toLowerCase().includes(query.trim().toLowerCase())).map((tag) => ({ tag, cost: costs.get(tag.id)! }));
  const used = found.filter(({ cost }) => cost.count).sort(sorts[sort].compare);
  const unused = found.filter(({ cost }) => !cost.count);
  const highest = Math.max(...used.map(({ cost }) => cost.cost));
  const narrowed = !!(start || end);
  return (
    <>
      <div className="nl-toolbar nl-tags-toolbar">
        {filter}
        {tags.length > 1 && (
          <>
            <label className="nl-tags-search"><Search size={15} aria-hidden="true" /><input type="search" aria-label="Find a tag" placeholder="Find a tag" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
            <NativeSelect wrapperClassName="nl-tags-sort" aria-label="Sort by" value={sort} onChange={(event) => setSort(event.target.value as keyof typeof sorts)}>
              {Object.entries(sorts).map(([value, { label }]) => <option key={value} value={value}>{label}</option>)}
            </NativeSelect>
          </>
        )}
      </div>
      {!!together.count && !query && used.length > 1 && (
        <p className="nl-tags-together">
          <strong>{dollars(together.cost)}</strong> across {count(together.count, "tagged transaction")}.
          {!!shared.count && ` ${count(shared.count, "transaction")} ${shared.count === 1 ? "has" : "have"} more than one tag. We count ${shared.count === 1 ? "it" : "each of them"} once here, so this is less than the tags below added up.`}
        </p>
      )}
      {!!used.length && (
        <ul className="nl-list nl-tags-list">
          {used.map(({ tag, cost }) => (
            <li key={tag.id}>
              <Link className="nl-tags-row" href={withPeriod(`/new/tags/${tag.id}`)}>
                <span className="nl-tags-about">
                  <strong><TagName tag={tag} /></strong>
                  <small>{dateSpan(cost.first!, cost.last!)} · {count(cost.count, "transaction")}</small>
                </span>
                <Mostly cost={cost} />
                <span className="nl-tags-cost">
                  <strong>{cost.cost < 0 ? `+${dollars(-cost.cost)}` : dollars(cost.cost)}</strong>
                  {cost.cost < 0 && <small>came in</small>}
                </span>
                <Bar cents={cost.cost} of={highest} color={tag.color} />
              </Link>
              <TagMenu tag={tag} compare={withPeriod(`/new/tags/compare?tags=${tag.id}`)} />
            </li>
          ))}
        </ul>
      )}
      {!found.length && <p className="nl-notice">No tag’s name has “{query.trim()}” in it. <button type="button" className="nl-secondary" onClick={() => setQuery("")}>Clear the search</button></p>}
      {!!found.length && !used.length && (
        <p className="nl-notice">
          {narrowed ? <>None of these tags were used on those dates. <button type="button" className="nl-secondary" onClick={clear}>Show all dates</button></> : "Nothing has a tag yet. Open one to add it to some transactions."}
        </p>
      )}
      {!!unused.length && (
        <details className="nl-tags-unused" open={!used.length}>
          <summary>{narrowed ? "Not used on those dates" : "Not used yet"} ({unused.length})</summary>
          <ul>
            {unused.map(({ tag }) => (
              <li key={tag.id}>
                <Link href={`/new/tags/${tag.id}`}><TagName tag={tag} /></Link>
                <TagMenu tag={tag} compare={`/new/tags/compare?tags=${tag.id}`} />
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

/** The two envelopes that paid most of it. */
function Mostly({ cost }: { cost: TagCost }) {
  const { envelopeName } = useTags();
  const paid = cost.envelopes.filter(({ cents }) => cents > 0);
  return <span className="nl-tags-mostly">{!!paid.length && `${paid.length > 2 ? "Mostly " : ""}${listOf(paid.slice(0, 2).map(({ id }) => envelopeName(id)))}`}</span>;
}
