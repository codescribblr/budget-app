"use client";
import { useMemo, useState } from "react";
import { MoreHorizontal, Plus, TriangleAlert, WandSparkles } from "lucide-react";
import { toast } from "sonner";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Switch } from "@/components/ui/switch";
import type { RuleRow as Rule } from "@/lib/db/tag-pages";
import { allTags } from "@/lib/split-tags";
import { dateSpan } from "@/lib/tag-costs";
import { ruleEnvelope, ruleMatches, ruleProblem, ruleWords, type RuleType } from "@/lib/tag-rules";
import { useBudget } from "../budget-context";
import { PageHeading, ReadOnlyNotice } from "../common";
import { NativeSelect } from "../native-select";
import { SetupDialog } from "../setup-dialog";
import { useSaving } from "../subscriptions/data";
import { usePastYear, useTags } from "./data";
import { Back, count, dollars, TagName } from "./parts";

export function TagRules() {
  const { rules, tags } = useTags();
  const { canEdit } = useBudget();
  const { subjects } = usePastYear();
  const [adding, setAdding] = useState(false);
  const order = new Map(tags.map(({ id }, place) => [id, place]));
  const sorted = [...rules].sort((a, b) => order.get(a.tag_id)! - order.get(b.tag_id)! || a.id - b.id);
  const matches = (rule: Rule) => subjects?.filter(({ subject }) => ruleMatches(rule, subject)).length;
  return (
    <>
      <Back />
      <PageHeading eyebrow="Tags" title="Automatic tagging" description="When you add or import a transaction without picking a tag, these rules pick for you.">
        {canEdit && !!tags.length && <button type="button" className="nl-primary" onClick={() => setAdding(true)}><Plus size={16} aria-hidden="true" /> New rule</button>}
      </PageHeading>
      <ReadOnlyNotice />
      {sorted.length ? (
        <>
          <ul className="nl-list nl-tags-rules">{sorted.map((rule) => <RuleRow key={rule.id} rule={rule} matches={matches(rule)} />)}</ul>
          <p className="nl-tags-help">If you pick a tag yourself, the rules stay out of it. They don’t change transactions you already have. If a tag keeps showing up where it shouldn’t, pause or fix its rule here.</p>
        </>
      ) : (
        <section className="nl-panel nl-tags-none">
          <WandSparkles size={28} aria-hidden="true" />
          <h2>No rules yet</h2>
          <p>{tags.length ? "Say what to look for, like a store’s name or an envelope, and we’ll add the tag from then on." : "Make a tag first. Then you can have it added for you."}</p>
          {canEdit && !!tags.length && <button type="button" className="nl-primary" onClick={() => setAdding(true)}><Plus size={16} aria-hidden="true" /> Make a rule</button>}
        </section>
      )}
      {adding && <RuleEditor close={() => setAdding(false)} />}
    </>
  );
}

/** A rule as a sentence, with a switch to pause it. `matches` is how many of the past year's transactions it fits. */
export function RuleRow({ rule, matches, compact = false }: { rule: Rule; matches?: number; compact?: boolean }) {
  const { tags, envelopes, save } = useTags();
  const { canEdit } = useBudget();
  const [saving, run] = useSaving();
  const [task, setTask] = useState<"edit" | "delete" | null>(null);
  const tag = tags.find(({ id }) => id === rule.tag_id);
  if (!tag) return null;
  const { when, what } = ruleWords(rule, envelopes);
  const problem = ruleProblem(rule, envelopes);
  const on = saving ? !rule.is_active : rule.is_active;
  const sentence = `When ${when} ${what}, add ${tag.name}`;
  return (
    <li data-off={!on || undefined}>
      <Switch className="nl-switch" checked={on} disabled={!canEdit} aria-busy={saving} aria-label={sentence} onCheckedChange={() => void run(async () => { await save({ do: "pause", id: rule.id, paused: rule.is_active }); })} />
      <div>
        <p>When {when} <strong>{what}</strong>{compact ? "" : <>, add <TagName tag={tag} /></>}</p>
        {problem ? <small className="nl-tags-problem"><TriangleAlert size={13} aria-hidden="true" /> {problem}</small>
          : !on ? <small>Paused</small>
          : matches !== undefined && <small>{matches ? `Fits ${count(matches, "transaction")} from the past year` : "Fits nothing from the past year"}</small>}
      </div>
      {canEdit && (
        <DropdownMenu>
          <DropdownMenuTrigger className="nl-icon-button" aria-label={`More for the rule: ${sentence}`}><MoreHorizontal size={18} aria-hidden="true" /></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => setTask("edit")}>Edit</DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onSelect={() => setTask("delete")}>Delete</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {task === "edit" && <RuleEditor rule={rule} close={() => setTask(null)} />}
      {task === "delete" && (
        <SetupDialog title="Delete this rule?" description={`${sentence}.`} dirty={false} allowUnchanged destructive canEdit={canEdit} saveLabel="Delete the rule" onClose={() => setTask(null)}
          onSave={async () => { await save({ do: "delete-rule", id: rule.id }); toast.success("The rule is deleted."); }}>
          <p>Transactions it already tagged keep their tag. If you might want it again, pause it instead.</p>
        </SetupDialog>
      )}
    </li>
  );
}

const looksAt: [RuleType, string][] = [
  ["merchant", "the store’s name has"],
  ["description", "the description has"],
  ["category", "the envelope is"],
  ["amount", "the total is exactly"],
];
const previewShown = 5;

/** Makes or changes a rule, and shows what it would have caught in the past year as you type. */
export function RuleEditor({ rule, tag, close }: { rule?: Rule; tag?: number; close: () => void }) {
  const { tags, envelopes, save } = useTags();
  const { canEdit } = useBudget();
  const { subjects, error, retry } = usePastYear();
  const [start] = useState({ tag: rule?.tag_id ?? tag ?? 0, type: rule?.rule_type ?? ("merchant" as RuleType), value: rule?.rule_value ?? "" });
  const [draft, setDraft] = useState(start);
  const [past, setPast] = useState(false);
  const [version] = useState(rule?.updated_at ?? null);
  const value = draft.value.trim();
  const wanted = { rule_type: draft.type, rule_value: value };
  const matches = value ? subjects?.filter(({ subject }) => ruleMatches(wanted, subject)).map(({ transaction }) => transaction) : undefined;
  const without = matches?.filter((transaction) => !allTags(transaction).some(({ id }) => id === draft.tag)) ?? [];
  const broad = !!matches && matches.length > 20 && matches.length * 4 >= subjects!.length;
  const problem = value ? ruleProblem(wanted, envelopes) : null;
  const stores = useMemo(() => {
    const uses = new Map<string, number>();
    for (const { subject } of subjects ?? []) if (subject.group) uses.set(subject.group, (uses.get(subject.group) ?? 0) + 1);
    return [...uses].sort((a, b) => b[1] - a[1]).slice(0, 100).map(([name]) => name);
  }, [subjects]);
  const pickable = envelopes.filter(({ id, is_archived, is_system, is_buffer }) => String(id) === draft.value || (!is_archived && !is_system && !is_buffer));
  const chosen = tags.find(({ id }) => id === draft.tag);
  return (
    <SetupDialog
      title={rule ? "Edit rule" : "New rule"}
      description="It works on transactions you add or import from now on, when you haven’t picked a tag."
      dirty={JSON.stringify(draft) !== JSON.stringify(start)}
      allowUnchanged={past && !!without.length}
      canEdit={canEdit}
      saveLabel={rule ? "Save the rule" : "Make the rule"}
      saveDisabled={!chosen || !value || !!problem}
      onSave={async () => {
        const ids = past ? without.map(({ id }) => id) : [];
        await save({ do: "rule", id: rule?.id ?? null, version, tag: draft.tag, type: draft.type, value, transactions: ids });
        toast.success(ids.length ? `Rule saved, and ${count(ids.length, "past transaction")} tagged.` : "Rule saved.");
      }}
      onClose={close}
    >
      <div className="nl-tags-sentence">
        <label>When
          <NativeSelect value={draft.type} onChange={(event) => setDraft({ ...draft, type: event.target.value as RuleType, value: "" })}>
            {looksAt.map(([type, label]) => <option key={type} value={type}>{label}</option>)}
          </NativeSelect>
        </label>
        {draft.type === "category" ? (
          <label>This envelope
            <NativeSelect value={draft.value} onChange={(event) => setDraft({ ...draft, value: event.target.value })}>
              <option value="">Pick an envelope</option>
              {!!draft.value && !ruleEnvelope(draft.value, envelopes) && <option value={draft.value}>{/^\d+$/.test(draft.value) ? "An envelope that was deleted" : `Any with “${draft.value}” in its name`}</option>}
              {pickable.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </NativeSelect>
          </label>
        ) : (
          <label>{draft.type === "amount" ? "This amount" : "These words"}
            <input autoFocus={!rule} value={draft.value} maxLength={200} inputMode={draft.type === "amount" ? "decimal" : undefined} placeholder={draft.type === "amount" ? "15.99" : draft.type === "merchant" ? "Home Depot" : "ticket"}
              list={draft.type === "merchant" ? "tag-rule-stores" : undefined} onChange={(event) => setDraft({ ...draft, value: event.target.value })} />
          </label>
        )}
        <label>Add this tag
          <NativeSelect value={draft.tag || ""} onChange={(event) => setDraft({ ...draft, tag: Number(event.target.value) })}>
            <option value="">Pick a tag</option>
            {tags.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </NativeSelect>
        </label>
        <datalist id="tag-rule-stores">{stores.map((name) => <option key={name} value={name} />)}</datalist>
      </div>
      <div className="nl-tags-effect" aria-live="polite">
        {problem ? <p className="nl-tags-problem"><TriangleAlert size={14} aria-hidden="true" /> {problem}</p>
          : !value ? <p>Fill this in and you’ll see what it fits from the past year.</p>
          : error && !subjects ? <p>We couldn’t load your past transactions to check this. You can still save it. <button type="button" className="nl-secondary" onClick={retry}>Try again</button></p>
          : !matches ? <p>Checking the past year…</p>
          : !matches.length ? <p><strong>Fits nothing from the past year.</strong> That’s fine if it’s for something new. Otherwise, check the spelling.</p>
          : (
            <>
              <p><strong>Fits {count(matches.length, "transaction")} from the past year</strong></p>
              {broad && <p className="nl-tags-problem"><TriangleAlert size={14} aria-hidden="true" /> That’s a big share of everything you’ve spent, so this may tag more than you want.</p>}
              <ul>
                {matches.slice(0, previewShown).map(({ id, date, name, total_amount }) => <li key={id}><span>{name}<small>{dateSpan(date, date)}</small></span><span>{dollars(Math.round(total_amount * 100))}</span></li>)}
              </ul>
              {matches.length > previewShown && <p>and {count(matches.length - previewShown, "more", "more")}</p>}
            </>
          )}
      </div>
      {!!chosen && !!without.length && (
        <label className="nl-tags-check"><input type="checkbox" checked={past} onChange={(event) => setPast(event.target.checked)} /><span>Also add “{chosen.name}” to the {without.length === 1 ? "one that doesn’t" : `${without.length.toLocaleString("en-US")} that don’t`} have it yet</span></label>
      )}
    </SetupDialog>
  );
}
