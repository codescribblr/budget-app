import { db, checked, listItems } from "./service";
import { seal, unseal, type Item } from "./provider";

interface Recovery {
  version: 1;
  credentials: string;
  owner: string;
  items: Item[];
}
const purpose = (budget: number, owner: string) =>
  "plaid-recovery-v1:" + budget + ":" + owner;
export async function exportPlaid(
  budget: number,
  owner: string,
): Promise<string[]> {
  const config = checked(
    await db()
      .from("plaid_pilots")
      .select("owner_id,credentials")
      .eq("account_id", budget)
      .maybeSingle(),
  );
  if (!config || config.owner_id !== owner) return [];
  return [
    seal(purpose(budget, owner), {
      version: 1,
      owner,
      credentials: config.credentials,
      items: await listItems(budget),
    }),
  ];
}
export function openBackup(budget: number, owner: string, data: string[]) {
  if (!data.length) return null;
  if (data.length !== 1) throw Error("Unexpected Plaid backup format");
  const saved = unseal<Recovery>(purpose(budget, owner), data[0]);
  if (
    saved.version !== 1 ||
    saved.owner !== owner ||
    saved.items.some((i) => i.account_id !== budget)
  )
    throw Error("Invalid Plaid backup");
  return saved;
}
/** An account that isn't restored is left out, and starts over if someone picks it again. */
export function restoredMappings(
  item: Item,
  cash: Map<number, number>,
  cards: Map<number, number>,
) {
  return item.mappings.map((m) => {
    const target = m.target && (m.kind === "credit_card" ? cards : cash).get(m.target);
    return target || !m.target ? { ...m, target: target || null } : { ...m, target: null, excluded: true, cursor: null };
  });
}
export async function restorePlaid(
  budget: number,
  saved: Recovery,
  cash: Map<number, number>,
  cards: Map<number, number>,
) {
  // Keep any newer deployment credentials. A complete loss can recover from the sealed account copy.
  checked(
    await db().from("plaid_pilots").upsert(
      {
        account_id: budget,
        owner_id: saved.owner,
        credentials: saved.credentials,
      },
      { onConflict: "account_id", ignoreDuplicates: true },
    ),
  );
  const existing = await listItems(budget);
  for (const item of saved.items) {
    // A saved token cannot restore authorization after a deliberate revocation.
    if (
      existing.some(
        (i) =>
          i.item_id === item.item_id &&
          ["disconnected", "disconnecting"].includes(i.lifecycle || ""),
      )
    )
      continue;
    const mappings = restoredMappings(item, cash, cards);
    checked(
      await db()
        .from("plaid_items")
        .upsert(
          {
            ...item,
            mappings,
            revision: crypto.randomUUID(),
            next_check: new Date().toISOString(),
          },
          { onConflict: "item_id" },
        ),
    );
  }
}
