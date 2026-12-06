import { NextResponse } from "next/server";
import {
  db,
  checked,
  listItems,
  pilot,
  sync,
  settingsUrl,
} from "@/lib/plaid/service";
import { session, finish } from "@/lib/plaid/link";
import { verifiedCallback } from "@/lib/plaid/webhook";
import { unseal } from "@/lib/plaid/provider";
import { NotificationService } from "@/lib/notifications/notification-service";

export async function POST(
  req: Request,
  { params }: { params: Promise<{ budget: string }> },
) {
  const ack = () => NextResponse.json({ received: true });
  const jwt = req.headers.get("plaid-verification");
  if (!jwt) return new Response(null, { status: 401 });
  if (Number(req.headers.get("content-length")) > 64_000)
    return new Response(null, { status: 413 });
  const raw = await req.text();
  if (Buffer.byteLength(raw) > 64_000)
    return new Response(null, { status: 413 });
  let event;
  try {
    event = JSON.parse(raw);
  } catch {
    return new Response(null, { status: 400 });
  }
  if (!event || event.environment !== "production")
    return new Response(null, { status: 400 });
  try {
    const budget = Number((await params).budget);
    if (!Number.isSafeInteger(budget) || budget < 1)
      return new Response(null, { status: 404 });
    const p = await pilot(budget);
    if (!p) return ack();
    const link = event.webhook_type === "LINK" ? await session(budget) : null;
    const item =
      typeof event.item_id === "string"
        ? (await listItems(budget)).find((i) => i.item_id === event.item_id)
        : null;
    if (
      !item &&
      (!link?.token_secret ||
        link.phase !== "open" ||
        unseal("plaid-link:" + link.id, link.token_secret) !== event.link_token)
    )
      return ack();
    if (!(await verifiedCallback(raw, jwt, p.call)))
      return new Response(null, { status: 401 });
    if (link) {
      const result = await finish(p, link);
      if (
        result?.phase === "open" &&
        ["ITEM_ADD_RESULT", "SESSION_FINISHED"].includes(event.webhook_code)
      )
        return new Response(null, { status: 503 });
      return ack();
    }
    if (!item || (item.lifecycle && item.lifecycle !== "active")) return ack();
    checked(
      await db()
        .from("plaid_items")
        .update({
          last_webhook_at: new Date().toISOString(),
          last_webhook_code: event.webhook_code,
        })
        .eq("id", item.id),
    );
    if (
      event.webhook_type === "ITEM" &&
      [
        "PENDING_DISCONNECT",
        "PENDING_EXPIRATION",
        "USER_PERMISSION_REVOKED",
        "USER_ACCOUNT_REVOKED",
      ].includes(event.webhook_code)
    ) {
      const applied = checked(
        await db().rpc("apply_plaid_sync", {
          p_id: item.id,
          p_revision: item.revision,
          p_updates: [],
          p_mappings: item.mappings,
          p_observed: new Date().toISOString(),
          p_status: "reconnect",
          p_code: event.webhook_code,
          p_url: settingsUrl(),
        }),
      );
      if (!applied) return new Response(null, { status: 503 });
    } else if (
      (event.webhook_type === "TRANSACTIONS" &&
        event.webhook_code === "SYNC_UPDATES_AVAILABLE") ||
      (event.webhook_type === "ITEM" &&
        ["ERROR", "LOGIN_REPAIRED", "NEW_ACCOUNTS_AVAILABLE"].includes(
          event.webhook_code,
        ))
    ) {
      const result = await sync(p, item, {
        force: true,
        repaired: event.webhook_code === "LOGIN_REPAIRED",
      });
      if (["changed", "retry"].includes(result.status))
        return new Response(null, { status: 503 });
    } else return ack();
    await new NotificationService().sendPlaidAlerts();
    return ack();
  } catch {
    return new Response(null, { status: 503 });
  }
}
