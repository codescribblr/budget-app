"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { X } from "lucide-react";
import { addUp, busiestStretch, compareTags, dateSpan, entriesFor, mainDifference, within } from "@/lib/tag-costs";
import { PageHeading } from "../common";
import { NativeSelect } from "../native-select";
import { usePeriod, useTags } from "./data";
import { Back, Bar, count, dollars, TagDot, TagName } from "./parts";

const most = 4;

export function CompareTags() {
  const { tags, transactions, envelopeName } = useTags();
  const params = useSearchParams();
  const { start, end, filter, withPeriod } = usePeriod();
  const wanted = [...new Set((params.get("tags") ?? "").split(",").map(Number))];
  const chosen = wanted.flatMap((id) => tags.filter((tag) => tag.id === id)).slice(0, most);
  function choose(ids: number[]) {
    const next = new URLSearchParams(params.toString());
    next.set("tags", ids.join(","));
    window.history.replaceState(null, "", `/new/tags/compare?${next.toString().replaceAll("%2C", ",")}`);
  }
  const ids = chosen.map(({ id }) => id);
  const shown = within(transactions, start, end);
  const { costs, together, shared } = compareTags(shown, ids);
  const cards = chosen.map((tag) => ({ tag, cost: costs.get(tag.id)!, stretch: busiestStretch(entriesFor(shown, [tag.id])) }));
  const envelopes = [...new Set(addUp(entriesFor(shown, ids)).envelopes.map(({ id }) => id))];
  const inEnvelope = (id: number, envelope: number | null) => costs.get(id)!.envelopes.find((item) => item.id === envelope)?.cents ?? 0;
  const highest = Math.max(0, ...envelopes.flatMap((envelope) => ids.map((id) => inEnvelope(id, envelope))));
  return (
    <>
      <Back href={withPeriod("/new/tags")} />
      <PageHeading eyebrow="Tags" title="Compare tags" description="Put two to four next to each other, like this year’s trip and last year’s." />
      <div className="nl-toolbar nl-tags-toolbar">
        {filter}
        {chosen.length < Math.min(most, tags.length) && (
          <NativeSelect wrapperClassName="nl-tags-sort" aria-label="Add a tag to compare" value="" onChange={(event) => choose([...ids, Number(event.target.value)])}>
            <option value="">Add a tag</option>
            {tags.filter(({ id }) => !ids.includes(id)).map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </NativeSelect>
        )}
      </div>
      {tags.length < 2 && <p className="nl-notice">You need two tags before you can compare them. <Link className="nl-secondary" href="/new/tags">Back to your tags</Link></p>}
      {!!cards.length && (
        <ul className="nl-tags-cards">
          {cards.map(({ tag, cost, stretch }) => (
            <li key={tag.id} className="nl-panel">
              <div><Link href={withPeriod(`/new/tags/${tag.id}`)}><TagName tag={tag} /></Link>
                <button type="button" className="nl-tags-remove" aria-label={`Stop comparing ${tag.name}`} onClick={() => choose(ids.filter((id) => id !== tag.id))}><X size={15} aria-hidden="true" /></button></div>
              <strong>{cost.cost < 0 ? `+${dollars(-cost.cost)}` : dollars(cost.cost)}</strong>
              <small>{cost.count ? `${dateSpan(stretch?.start ?? cost.first!, stretch?.end ?? cost.last!)} · ${count(cost.count, "transaction")}` : start || end ? "Not used on those dates" : "Not used yet"}</small>
              {stretch && cost.cost > 0 && <small>{dollars(Math.round(cost.cost / stretch.days))} a day over {stretch.days} days</small>}
            </li>
          ))}
        </ul>
      )}
      {chosen.length < 2 && tags.length > 1 && <p className="nl-notice">{chosen.length ? "Add another tag to see them side by side." : "Pick the tags you’d like to compare."}</p>}
      {chosen.length > 1 && (
        <>
          <div className="nl-tags-together">
            {cards.length === 2 && <Difference cards={cards} />}
            {shared.count ? (
              <p><strong>{count(shared.count, "transaction")}, {dollars(Math.abs(shared.cents))} in all, {shared.count === 1 ? "has" : "have"} more than one of these tags.</strong> Each tag’s cost includes that money, so don’t add them up. Counted once, they cost {dollars(together.cost)} together.</p>
            ) : (
              <p>Together they cost {dollars(together.cost)}. They don’t share any transactions.</p>
            )}
          </div>
          {!!envelopes.length && (
            <section className="nl-panel">
              <h2>Envelope by envelope</h2>
              <ul className="nl-tags-groups">
                {envelopes.map((envelope) => (
                  <li key={envelope}>
                    <h3>{envelopeName(envelope)}</h3>
                    <ul>
                      {chosen.map((tag) => {
                        const cents = inEnvelope(tag.id, envelope);
                        return (
                          <li key={tag.id} data-none={!cents || undefined}>
                            <span><TagDot color={tag.color} />{tag.name}</span>
                            <Bar cents={cents} of={highest} color={tag.color} />
                            <strong>{cents < 0 ? `+${dollars(-cents)}` : dollars(cents)}</strong>
                          </li>
                        );
                      })}
                    </ul>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </>
  );
}

function Difference({ cards: [a, b] }: { cards: { tag: { name: string }; cost: ReturnType<typeof addUp> }[] }) {
  const { envelopeName } = useTags();
  const [more, less] = a.cost.cost >= b.cost.cost ? [a, b] : [b, a];
  if (!more.cost.count || !less.cost.count) return null;
  const difference = more.cost.cost - less.cost.cost;
  if (!difference) return <p><strong>They cost the same.</strong></p>;
  const main = mainDifference(more.cost, less.cost);
  return <p><strong>{more.tag.name} cost {dollars(difference)} more than {less.tag.name}.</strong>{main && ` Most of that is ${envelopeName(main.id)}.`}</p>;
}
