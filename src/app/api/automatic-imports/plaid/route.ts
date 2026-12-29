import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/lib/supabase-queries";
import { getActiveAccountId } from "@/lib/account-context";
import {
  listItems,
  editItem,
  refreshAccounts,
  disconnect,
  mapAccounts,
  pilot,
  sync,
  targets,
} from "@/lib/plaid/service";
import { finish, session, start } from "@/lib/plaid/link";
import { ProviderError } from "@/lib/plaid/provider";

const response = (body: unknown, status = 200) =>
  NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
async function context() {
  const { user } = await getAuthenticatedUser();
  const budget = await getActiveAccountId();
  return budget ? pilot(budget, user.id) : null;
}
export async function GET() {
  try {
    const p = await context();
    if (!p) return response({ available: false });
    const [items, choices, s] = await Promise.all([
      listItems(p.budget),
      targets(p.budget),
      session(p.budget),
    ]);
    return response({
      available: true,
      budget: p.budget,
      targets: choices.map(({ id, name, kind }) => ({ id, name, kind })),
      items: items
        .filter((i) => i.lifecycle !== "disconnected")
        .map((i) => ({
          lifecycle: i.lifecycle ?? "active",
          id: i.id,
          institution: i.institution,
          revision: i.revision,
          status: i.status,
          code: i.error_code,
          lastSuccess: i.last_success,
          mappings: i.mappings.map(({ cursor, ...m }) => m),
        })),
      session: s
        ? { id: s.id, phase: s.phase, repair: s.repair_id, message: s.message }
        : null,
    });
  } catch {
    return response(
      { error: "Could not load bank connections. Please try again." },
      503,
    );
  }
}
const command = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("open"),
    item: z.uuid().nullable(),
    modern: z.boolean().optional(),
  }),
  z.object({ action: z.literal("finish"), session: z.uuid() }),
  z.object({ action: z.literal("sync"), item: z.uuid() }),
  ...(
    [
      "activate",
      "deactivate",
      "refresh",
      "disconnect",
      "refreshBalance",
    ] as const
  ).map((action) =>
    z.object({
      action: z.literal(action),
      item: z.uuid(),
      revision: z.uuid(),
    }),
  ),
  z.object({
    action: z.literal("map"),
    item: z.uuid(),
    revision: z.uuid(),
    choices: z
      .array(
        z.object({
          remote: z.string().min(1),
          target: z.number().int().positive().nullable(),
          holdBalance: z.boolean(),
          dateField: z.enum(["posted", "authorized"]).optional(),
          descriptionField: z.enum(["bank", "merchant"]).optional(),
          reverseAmounts: z.boolean().optional(),
        }),
      )
      .max(100),
  }),
]);
export async function POST(req: Request) {
  try {
    if (!req.headers.get("content-type")?.startsWith("application/json"))
      return response({ error: "JSON required" }, 415);
    const p = await context();
    if (!p)
      return response({ error: "Plaid is coming soon for this budget." }, 403);
    const input = await req.json();
    if (input.budget !== p.budget)
      return response(
        { error: "Your active budget changed. Reload the page." },
        409,
      );
    const parsed = command.safeParse(input);
    if (!parsed.success)
      return response({ error: "Invalid connection request." }, 400);
    const c = parsed.data;
    if (c.action === "finish") {
      const s = await session(p.budget);
      if (!s || s.id !== c.session)
        return response(
          { error: "This connection session is no longer active." },
          409,
        );
      const result = await finish(p, s);
      return response({ phase: result?.phase, message: result?.message });
    }
    const items = await listItems(p.budget);
    const item = items.find((i) => i.id === c.item);
    if (c.item && !item)
      return response({ error: "Connection not found." }, 404);
    if (c.action === "open")
      return response(await start(p, item ?? null, c.modern));
    if (!item) return response({ error: "Select a bank connection." }, 400);
    if (item.lifecycle === "disconnected")
      return response({ error: "Connection was disconnected." }, 410);
    if ("revision" in c && c.revision !== item.revision)
      return response(
        { error: "Connection changed. Reload and try again." },
        409,
      );
    if (c.action === "disconnect") {
      const active = await session(p.budget);
      if (
        active?.repair_id === item.id &&
        ["starting", "open", "exchanging", "uncertain"].includes(active.phase)
      )
        return response(
          { error: "Finish or exit the current bank sign-in first." },
          409,
        );
      await disconnect(p, item);
      return response({ disconnected: true });
    }
    if (item.lifecycle === "disconnecting")
      return response({ error: "Finish disconnecting this bank first." }, 409);
    if (c.action === "activate" || c.action === "deactivate") {
      await editItem(p, item, c.action === "activate" ? "active" : "paused");
      return response({ saved: true });
    }
    if (c.action === "refresh") {
      await refreshAccounts(p, item);
      return response({ refreshed: true });
    }
    if (c.action === "map") {
      if (c.revision !== item.revision)
        return response(
          { error: "Connection changed. Reload before saving." },
          409,
        );
      await mapAccounts(p, item, c.choices);
      return response({ saved: true });
    }
    return response(
      await sync(p, item, {
        force: true,
        liveBalance: c.action === "refreshBalance",
      }),
    );
  } catch (e) {
    const known = [
      "Another connection is in progress.",
      "Activate this connection first.",
      "Check the current connection before starting another.",
      "The ten trial connections are in use.",
      "Choose a matching account in your budget",
      "Choose a different target for each account",
      "Connection changed. Reload and try again.",
    ];
    const error =
      e instanceof ProviderError
        ? "Plaid could not finish this step (" +
          e.code +
          "). You can retry the existing connection."
        : e instanceof Error && known.includes(e.message)
          ? e.message
          : "Could not complete this step. Check the connection and try again.";
    return response({ error }, 409);
  }
}
