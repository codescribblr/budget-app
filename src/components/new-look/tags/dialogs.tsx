"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { MoreHorizontal } from "lucide-react";
import { toast } from "sonner";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { TagRow } from "@/lib/db/tag-pages";
import { costOf, previewMerge } from "@/lib/tag-costs";
import { useBudget } from "../budget-context";
import { NativeSelect } from "../native-select";
import { SetupDialog } from "../setup-dialog";
import { useTags } from "./data";
import { count, dollars, tagColors, TagDot, TagName } from "./parts";

/** Makes a tag, or changes one's name, color and note. */
export function TagEditor({ tag, close }: { tag?: TagRow; close: () => void }) {
  const { tags, save } = useTags();
  const { canEdit } = useBudget();
  const router = useRouter();
  // A new tag starts with the color used least.
  const [first] = useState(() => tagColors.map(([color]) => ({ color, uses: tags.filter((other) => other.color?.toLowerCase() === color).length })).sort((a, b) => a.uses - b.uses)[0].color);
  const start = { name: tag?.name ?? "", color: tag ? tag.color ?? null : first, description: tag?.description ?? "" };
  const [draft, setDraft] = useState(start);
  // The version on screen when it opened. A save from somewhere else makes this one stop and ask.
  const [version] = useState(tag?.updated_at);
  const name = draft.name.trim();
  const taken = tags.some((other) => other.id !== tag?.id && other.name.toLowerCase() === name.toLowerCase());
  const colors: (readonly [string, string])[] = [...tagColors];
  if (start.color && !colors.some(([color]) => color === start.color!.toLowerCase())) colors.push([start.color, "The color it has now"]);
  async function submit() {
    const values = { name, color: draft.color, description: draft.description.trim() || null };
    if (tag) {
      await save({ do: "edit", id: tag.id, version: version!, ...values });
      toast.success("Tag saved.");
    } else {
      const id = await save({ do: "create", ...values });
      router.push(`/new/tags/${id}`);
    }
  }
  return (
    <SetupDialog
      title={tag ? "Edit tag" : "New tag"}
      description={tag ? "The new name and color show up everywhere the tag is used." : "Name it after what the money was for, like a trip, a project or a person."}
      dirty={JSON.stringify(draft) !== JSON.stringify(start)}
      canEdit={canEdit}
      saveLabel={tag ? "Save" : "Make the tag"}
      saveDisabled={!name || taken}
      onSave={submit}
      onClose={close}
    >
      <label>Name
        <input autoFocus maxLength={50} value={draft.name} placeholder="Beach trip 2026" aria-invalid={taken} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
        {taken && <small role="alert">You already have a tag with this name.</small>}
      </label>
      <fieldset className="nl-tag-colors">
        <legend>Color</legend>
        {colors.map(([color, label]) => (
          <label key={color} title={label}>
            <input type="radio" name="color" aria-label={label} checked={draft.color?.toLowerCase() === color.toLowerCase()} onChange={() => setDraft({ ...draft, color })} />
            <TagDot color={color} />
          </label>
        ))}
      </fieldset>
      <label>Note (optional)
        <textarea rows={2} maxLength={500} value={draft.description} placeholder="Anything worth remembering about it" onChange={(event) => setDraft({ ...draft, description: event.target.value })} />
      </label>
    </SetupDialog>
  );
}

function MergeTag({ tag, close, leave }: { tag: TagRow; close: () => void; leave?: (into: number) => void }) {
  const { tags, rules, transactions, save } = useTags();
  const { canEdit } = useBudget();
  const [into, setInto] = useState<number | null>(null);
  const target = tags.find(({ id }) => id === into);
  const preview = target && previewMerge(transactions, tag.id, target.id);
  const moving = rules.filter((rule) => rule.tag_id === tag.id).length;
  return (
    <SetupDialog
      title={`Merge “${tag.name}”`}
      description="Use this when two tags mean the same thing. Everything moves to the tag you pick, and this one goes away."
      dirty={!!target}
      canEdit={canEdit}
      saveLabel="Merge the tags"
      onSave={async () => {
        await save({ do: "merge", from: tag.id, into: target!.id });
        toast.success(`“${tag.name}” is part of “${target!.name}” now.`);
        leave?.(target!.id);
      }}
      onClose={close}
    >
      <label>Merge it into
        <NativeSelect value={into ?? ""} onChange={(event) => setInto(Number(event.target.value) || null)}>
          <option value="">Pick a tag</option>
          {tags.filter(({ id }) => id !== tag.id).map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </NativeSelect>
      </label>
      {preview && target && (
        <div className="nl-tags-effect" aria-live="polite">
          <strong><TagName tag={target} /></strong>
          <dl>
            <div><dt>Cost now</dt><dd>{dollars(preview.before.cost)}</dd></div>
            <div><dt>Cost after</dt><dd>{dollars(preview.after.cost)}</dd></div>
          </dl>
          <p>
            {preview.moving ? `${count(preview.moving, "transaction")} ${preview.moving === 1 ? "moves" : "move"} over.` : "No transactions have this tag, so none move."}
            {!!preview.both && ` ${preview.both === preview.moving ? (preview.both === 1 ? "It already has" : "They already have") : `${preview.both} of them already ${preview.both === 1 ? "has" : "have"}`} both tags, and we count that money once.`}
            {!!moving && ` ${count(moving, "automatic rule")} ${moving === 1 ? "moves" : "move"} too.`}
          </p>
          <p>You can’t undo a merge.</p>
        </div>
      )}
    </SetupDialog>
  );
}

function DeleteTag({ tag, close, leave }: { tag: TagRow; close: () => void; leave?: () => void }) {
  const { rules, transactions, save } = useTags();
  const { canEdit } = useBudget();
  const { count: used, cost } = costOf(transactions, [tag.id]);
  const gone = rules.filter((rule) => rule.tag_id === tag.id).length;
  return (
    <SetupDialog
      title={`Delete “${tag.name}”?`}
      description="You can’t undo this."
      dirty={false}
      allowUnchanged
      destructive
      canEdit={canEdit}
      saveLabel="Delete the tag"
      onSave={async () => {
        await save({ do: "delete", id: tag.id });
        toast.success(`“${tag.name}” is deleted.`);
        leave?.();
      }}
      onClose={close}
    >
      <p>
        {used ? `${count(used, "transaction")} ${used === 1 ? "loses" : "lose"} this tag, and you won’t be able to see that they cost ${dollars(cost)} together. The transactions themselves stay, and so do your envelopes and balances.` : "No transactions have this tag."}
        {!!gone && ` ${count(gone, "automatic rule")} that ${gone === 1 ? "adds" : "add"} it ${gone === 1 ? "is" : "are"} deleted too.`}
      </p>
      {!!used && <p className="nl-setup-help">If another tag means the same thing, merge them instead. That keeps the history.</p>}
    </SetupDialog>
  );
}

/** Everything else that can be done to a tag. `leave` runs when it's gone, for a page that was showing it. */
export function TagMenu({ tag, compare, leave, children }: { tag: TagRow; compare: string; leave?: (into?: number) => void; children?: React.ReactNode }) {
  const { tags } = useTags();
  const { canEdit } = useBudget();
  const router = useRouter();
  const [task, setTask] = useState<"edit" | "merge" | "delete" | null>(null);
  const close = () => setTask(null);
  const others = tags.length > 1;
  if (!canEdit && !others && !children) return null;
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger className="nl-icon-button" aria-label={`More for ${tag.name}`}><MoreHorizontal size={18} aria-hidden="true" /></DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {canEdit && <DropdownMenuItem onSelect={() => setTask("edit")}>Edit name or color</DropdownMenuItem>}
          {others && <DropdownMenuItem onSelect={() => router.push(compare)}>Compare with another tag</DropdownMenuItem>}
          {children}
          {canEdit && others && <DropdownMenuItem onSelect={() => setTask("merge")}>Merge into another tag</DropdownMenuItem>}
          {canEdit && <DropdownMenuItem variant="destructive" onSelect={() => setTask("delete")}>Delete</DropdownMenuItem>}
        </DropdownMenuContent>
      </DropdownMenu>
      {task === "edit" && <TagEditor tag={tag} close={close} />}
      {task === "merge" && <MergeTag tag={tag} close={close} leave={leave} />}
      {task === "delete" && <DeleteTag tag={tag} close={close} leave={leave} />}
    </>
  );
}
