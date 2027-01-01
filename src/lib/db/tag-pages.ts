import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { deleteTag, mergeTags, bulkAssignTags, bulkRemoveTags } from "@/lib/db/tags";
import { deleteTagRule } from "@/lib/db/tag-rules";
import { resolveMerchantDisplayName } from "@/lib/merchant-grouping";
import { linkIds, placeTags } from "@/lib/split-tags";
import { chunkValues, fetchAllPages } from "@/lib/supabase/fetch-all-pages";
import type { TaggedTransaction } from "@/lib/tag-costs";
import type { Tag, TagRule } from "@/lib/types";

export type TagRow = Pick<Tag, "id" | "name" | "color" | "description" | "updated_at">;
export type RuleRow = Pick<TagRule, "id" | "tag_id" | "rule_type" | "rule_value" | "is_active" | "updated_at">;
export interface EnvelopeRow {
  id: number;
  name: string;
  is_archived: boolean | null;
  is_system: boolean | null;
  is_buffer: boolean | null;
}
/** Everything the tag pages show. They work out each cost from the same transactions. */
export interface TagsData {
  tags: TagRow[];
  rules: RuleRow[];
  envelopes: EnvelopeRow[];
  transactions: TaggedTransaction[];
}
/** `group` is the budget's own name for the store, which is what rules look at. */
export type RecentTransaction = TaggedTransaction & { group: string | null };

async function rowsOf<T>(query: PromiseLike<{ data: unknown; error: unknown }>): Promise<T> {
  const { data, error } = await query;
  if (error) throw error;
  return data as T;
}

interface Row {
  id: number;
  date: string;
  description: string;
  transaction_type: "income" | "expense" | null;
  total_amount: number | string;
  merchant_groups: { display_name: string; global_merchants: { display_name: string; status: string } | null } | null;
  merchant_override: { display_name: string } | null;
  transaction_splits: { id: number; category_id: number; amount: number | string }[];
  transaction_tags: { split_id: number | null; tag_id: number }[];
}
const columns = (tagged: boolean) =>
  "id,date,description,transaction_type,total_amount,merchant_groups(display_name,global_merchants(display_name,status))," +
  `merchant_override:global_merchants!merchant_override_id(display_name),transaction_splits(id,category_id,amount),transaction_tags${tagged ? "!inner" : ""}(split_id,tag_id)`;

function toTransaction(row: Row): RecentTransaction {
  const shared = row.merchant_groups?.global_merchants;
  const { tags, splits } = placeTags(linkIds(row.transaction_tags), row.transaction_splits);
  return {
    id: row.id,
    date: row.date,
    name: resolveMerchantDisplayName(row.description, row.merchant_override?.display_name, shared?.status === "active" ? shared.display_name : null, row.merchant_groups?.display_name),
    description: row.description,
    group: row.merchant_groups?.display_name ?? null,
    transaction_type: row.transaction_type === "income" ? "income" : "expense",
    total_amount: Number(row.total_amount),
    tags,
    splits: splits.map(({ category_id, amount, tags }) => ({ category_id, amount: Number(amount), tags })),
  };
}

export async function readTags(supabase: SupabaseClient, budgetId: number): Promise<TagsData> {
  const [tags, rules, envelopes, rows] = await Promise.all([
    rowsOf<TagRow[]>(supabase.from("tags").select("id,name,color,description,updated_at").eq("account_id", budgetId).order("name")),
    rowsOf<RuleRow[]>(supabase.from("tag_rules").select("id,tag_id,rule_type,rule_value,is_active,updated_at").eq("account_id", budgetId).order("id")),
    rowsOf<EnvelopeRow[]>(supabase.from("categories").select("id,name,is_archived,is_system,is_buffer").eq("account_id", budgetId).order("name")),
    fetchAllPages((from, to) =>
      rowsOf<Row[]>(supabase.from("transactions").select(columns(true)).eq("budget_account_id", budgetId).eq("merchant_groups.account_id", budgetId).order("id").range(from, to)),
    ),
  ]);
  return { tags, rules, envelopes, transactions: rows.map((row) => { const { group: _, ...transaction } = toTransaction(row); return transaction; }) };
}

/** Every transaction on these days, tagged or not. */
export async function readDays(supabase: SupabaseClient, budgetId: number, from: string, to: string): Promise<RecentTransaction[]> {
  const rows = await fetchAllPages((first, last) =>
    rowsOf<Row[]>(
      supabase.from("transactions").select(columns(false)).eq("budget_account_id", budgetId).eq("merchant_groups.account_id", budgetId)
        .gte("date", from).lte("date", to).order("date", { ascending: false }).order("id", { ascending: false }).range(first, last),
    ),
  );
  return rows.map(toTransaction);
}

const id = z.number().int().positive();
const name = z.string().trim().min(1, "Give the tag a name.").max(50, "Keep the name to 50 characters or fewer.");
const color = z.string().regex(/^#[0-9a-f]{6}$/i).nullable();
const description = z.string().trim().max(500, "Keep the note to 500 characters or fewer.").nullable();
const transactions = z.array(id).max(5000);
const rule = {
  tag: id,
  type: z.enum(["category", "merchant", "description", "amount"]),
  value: z.string().trim().min(1, "Say what the rule should look for.").max(200, "Keep it to 200 characters or fewer."),
};
/** `version` is the record's updated_at when the page read it. */
const version = z.string().min(1);

export const tagChange = z.discriminatedUnion("do", [
  z.strictObject({ do: z.literal("create"), name, color, description }),
  z.strictObject({ do: z.literal("edit"), id, version, name, color, description }),
  z.strictObject({ do: z.literal("delete"), id }),
  z.strictObject({ do: z.literal("merge"), from: id, into: id }),
  z.strictObject({ do: z.literal("tag"), id, transactions: transactions.min(1), on: z.boolean() }),
  // Making or changing a rule can also tag transactions that are already here.
  z.strictObject({ do: z.literal("rule"), id: id.nullable(), version: version.nullable(), ...rule, transactions }),
  z.strictObject({ do: z.literal("pause"), id, paused: z.boolean() }),
  z.strictObject({ do: z.literal("delete-rule"), id }),
]);
export type TagChange = z.infer<typeof tagChange>;

/** A refusal in words the person can act on. */
export class TagRefusal extends Error {
  constructor(message: string, public status = 409) { super(message); }
}
const gone = (what: "tag" | "rule") => new TagRefusal(`That ${what} isn’t in this budget anymore. Somebody may have deleted it.`, 404);

async function requireOwn(supabase: SupabaseClient, table: "tags" | "tag_rules", budgetId: number, ids: number[]) {
  const rows = await rowsOf<{ id: number }[]>(supabase.from(table).select("id").eq("account_id", budgetId).in("id", ids));
  if (rows.length !== new Set(ids).size) throw gone(table === "tags" ? "tag" : "rule");
}

/** Saves over the version the person was looking at, and refuses when somebody has changed it since. */
async function replace(supabase: SupabaseClient, table: "tags" | "tag_rules", budgetId: number, recordId: number, seen: string, values: object) {
  const saved = await rowsOf<{ id: number }[]>(
    supabase.from(table).update({ ...values, updated_at: new Date().toISOString() }).eq("id", recordId).eq("account_id", budgetId).eq("updated_at", seen).select("id"),
  );
  if (saved.length) return;
  await requireOwn(supabase, table, budgetId, [recordId]);
  throw new TagRefusal("This changed somewhere else while you had it open. Close it, check the latest, and try again.");
}

async function saving<T>(work: Promise<T>, tagName: string): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if ((error as { code?: string })?.code === "23505") throw new TagRefusal(`You already have a tag called “${tagName}”.`);
    throw error;
  }
}

/** Makes one change. Gives back the new record's id when it made one. */
export async function saveTagChange(supabase: SupabaseClient, userId: string, budgetId: number, change: TagChange): Promise<number | null> {
  const mine = { user_id: userId, account_id: budgetId };
  const tagAll = async (tag: number, ids: number[]) => {
    for (const chunk of chunkValues([...new Set(ids)], 500)) await bulkAssignTags(chunk, [tag]);
  };
  switch (change.do) {
    case "create": {
      const { name, color, description } = change;
      const made = await saving(rowsOf<{ id: number }>(supabase.from("tags").insert({ ...mine, name, color, description: description || null }).select("id").single()), name);
      return made.id;
    }
    case "edit": {
      const { name, color, description } = change;
      await saving(replace(supabase, "tags", budgetId, change.id, change.version, { name, color, description: description || null }), name);
      return null;
    }
    case "delete":
      await requireOwn(supabase, "tags", budgetId, [change.id]);
      await deleteTag(change.id, true);
      return null;
    case "merge":
      if (change.from === change.into) throw new TagRefusal("Choose a different tag to merge into.", 400);
      await requireOwn(supabase, "tags", budgetId, [change.from, change.into]);
      await mergeTags([change.from], change.into);
      return null;
    case "tag":
      await requireOwn(supabase, "tags", budgetId, [change.id]);
      if (change.on) await tagAll(change.id, change.transactions);
      else for (const chunk of chunkValues([...new Set(change.transactions)], 200)) await bulkRemoveTags(chunk, [change.id]);
      return null;
    case "rule": {
      await requireOwn(supabase, "tags", budgetId, [change.tag]);
      const values = { tag_id: change.tag, rule_type: change.type, rule_value: change.value };
      let made: number | null = null;
      if (change.id && change.version) await replace(supabase, "tag_rules", budgetId, change.id, change.version, values);
      else made = (await rowsOf<{ id: number }>(supabase.from("tag_rules").insert({ ...mine, ...values }).select("id").single())).id;
      if (change.transactions.length) await tagAll(change.tag, change.transactions);
      return made;
    }
    case "pause":
      await requireOwn(supabase, "tag_rules", budgetId, [change.id]);
      await rowsOf(supabase.from("tag_rules").update({ is_active: !change.paused, updated_at: new Date().toISOString() }).eq("id", change.id).eq("account_id", budgetId));
      return null;
    case "delete-rule":
      await requireOwn(supabase, "tag_rules", budgetId, [change.id]);
      await deleteTagRule(change.id);
      return null;
  }
}
