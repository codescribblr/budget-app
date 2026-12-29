import { APP_NAME } from "@/lib/branding";
import { NotificationService } from "@/lib/notifications/notification-service";
import {
  db,
  finishDisconnects,
  pilot,
  checked,
  access,
  listItems,
  sync,
  settingsUrl,
  sealedAccess,
} from "./service";
import type { Pilot } from "./service";
import {
  seal,
  unseal,
  hostedDestination,
  ProviderError,
  type Item,
} from "./provider";

type LinkPhase =
  | "starting"
  | "open"
  | "exchanging"
  | "complete"
  | "ended"
  | "uncertain";
interface Session {
  id: string;
  account_id: number;
  repair_id: string | null;
  phase: LinkPhase;
  expires_at: string;
  hosted_url: string | null;
  token_secret: string | null;
  result_id: string | null;
  message: string | null;
}
interface LinkResult {
  ended_at?: string;
  events?: {
    event_name: string;
    timestamp?: string;
    event_metadata?: {
      exit_status?: string;
      error_code?: string;
      institution_name?: string;
    };
  }[];
  results?: {
    item_add_results?: {
      public_token: string;
      institution: { institution_id: string; name: string };
    }[];
  };
}
function endedMessage(events: NonNullable<LinkResult["events"]>) {
  const issue = events
    .filter(
      (event) =>
        ["ERROR", "EXIT"].includes(event.event_name) &&
        event.event_metadata?.error_code,
    )
    .reverse()
    .sort(
      (a, b) =>
        (Date.parse(b.timestamp || "") || 0) -
        (Date.parse(a.timestamp || "") || 0),
    )[0]?.event_metadata;
  if (!issue)
    return "Sign-in ended before the connection completed. You can try again.";
  const bank = issue.institution_name || "The bank";
  switch (issue.error_code) {
    case "INSTITUTION_DOWN":
    case "INSTITUTION_NOT_RESPONDING":
    case "INSTITUTION_NOT_AVAILABLE":
      return (
        bank +
        " is temporarily unavailable through Plaid. Try connecting again later."
      );
    case "INVALID_CREDENTIALS":
    case "INVALID_UPDATED_USERNAME":
      return (
        bank +
        " rejected the sign-in details. Check your bank username and password before retrying."
      );
    case "INVALID_MFA":
      return (
        bank +
        " could not verify your identity. Restart the connection and complete the new verification request."
      );
    case "ITEM_LOCKED":
      return (
        "Sign in directly with " +
        (issue.institution_name || "your bank") +
        " to unlock access before reconnecting."
      );
    case "PRODUCTS_NOT_SUPPORTED":
      return (
        bank +
        " does not support the requested budget connection through Plaid."
      );
    default:
      return "Plaid could not finish the bank connection. You can try again.";
  }
}
const expires = (time: string) => Date.parse(time) <= Date.now();
export async function session(budget: number): Promise<Session | null> {
  return checked(
    await db()
      .from("plaid_link_sessions")
      .select("*")
      .eq("account_id", budget)
      .maybeSingle(),
  );
}
async function change(s: Session, patch: Partial<Session>) {
  return checked(
    await db()
      .from("plaid_link_sessions")
      .update(patch)
      .eq("account_id", s.account_id)
      .eq("id", s.id)
      .eq("phase", s.phase)
      .select("*")
      .maybeSingle(),
  ) as Session | null;
}
function openUrl(s: Session) {
  return hostedDestination(
    unseal<string>("plaid-hosted:" + s.id, s.hosted_url!),
  );
}
export async function start(p: Pilot, item: Item | null, modern = false) {
  if (item?.lifecycle && item.lifecycle !== "active")
    throw Error("Activate this connection first.");
  const old = await session(p.budget);
  if (old && !["complete", "ended"].includes(old.phase)) {
    if (
      old.phase === "open" &&
      old.repair_id === (item?.id ?? null) &&
      !expires(old.expires_at)
    )
      return { url: openUrl(old) };
    await finish(p, old);
    throw Error("Check the current connection before starting another.");
  }
  const items = await listItems(p.budget);
  if (!item && items.length >= 10)
    throw Error("The ten trial connections are in use.");
  const id = crypto.randomUUID(),
    row = {
      id,
      account_id: p.budget,
      repair_id: item?.id ?? null,
      phase: "starting" as const,
      expires_at: new Date(Date.now() + 60_000).toISOString(),
      token_secret: null,
      hosted_url: null,
      result_id: null,
      message: null,
    };
  if (old) {
    if (!(await change(old, row)))
      throw Error("Another connection is in progress.");
  } else checked(await db().from("plaid_link_sessions").insert(row));
  try {
    const link = await p.call<{
      link_token: string;
      hosted_link_url: string;
      expiration: string;
    }>("/link/token/create", {
      user: { client_user_id: item?.client_user_id || p.owner },
      client_name: APP_NAME,
      webhook: new URL("/api/webhooks/plaid/" + p.budget, settingsUrl()).href,
      language: "en",
      country_codes: ["US"],
      hosted_link: {
        completion_redirect_uri: new URL(
          (modern ? "/new" : "") +
            "/settings/automatic-imports?plaidReturn=" +
            id,
          settingsUrl(),
        ).href,
        url_lifetime_seconds: 1800,
      },
      ...(item
        ? {
            access_token: access(item),
            update: { account_selection_enabled: true },
          }
        : {
            products: ["transactions"],
            account_filters: {
              depository: { account_subtypes: ["checking", "savings"] },
              credit: { account_subtypes: ["credit card"] },
            },
          }),
    });
    const url = hostedDestination(link.hosted_link_url);
    if (
      !(await change(row, {
        phase: "open",
        token_secret: seal("plaid-link:" + id, link.link_token),
        hosted_url: seal("plaid-hosted:" + id, url),
        expires_at: link.expiration,
      }))
    )
      throw Error();
    return { url };
  } catch (e) {
    await change(row, {
      phase: "ended",
      message: "Plaid could not open. Try again.",
    });
    throw e;
  }
}
export async function finish(p: Pilot, s: Session) {
  const complete = (active: Session, id: string) =>
    change(active, {
      phase: "complete",
      result_id: id,
      token_secret: null,
      hosted_url: null,
      message: null,
    });
  // Link callbacks, browser returns and the scheduled recovery job can each
  // finish the exchange. Discover the accounts before any of them marks it done.
  const finishSavedItem = async (active: Session) => {
    const item = checked(
      await db()
        .from("plaid_items")
        .select("*")
        .eq("account_id", p.budget)
        .eq("id", active.id)
        .maybeSingle(),
    ) as Item | null;
    if (!item) return null;
    if (!item.mappings.length) await sync(p, item, { force: true });
    return complete(active, item.id);
  };
  if (s.phase === "starting" && expires(s.expires_at))
    return change(s, {
      phase: "ended",
      message: "The connection did not open. Try again.",
    });
  if (s.phase === "exchanging") {
    const done = await finishSavedItem(s);
    if (done) return done;
    if (expires(s.expires_at))
      return change(s, {
        phase: "uncertain",
        message:
          "The exchange needs review. Keep this session to protect your trial connection.",
      });
  }
  if (s.phase !== "open") return s;
  let sessions: LinkResult[];
  try {
    const r = await p.call<{ link_sessions: LinkResult[] }>("/link/token/get", {
      link_token: unseal("plaid-link:" + s.id, s.token_secret!),
    });
    sessions = r.link_sessions || [];
  } catch (e) {
    if (
      e instanceof ProviderError &&
      e.code === "INVALID_LINK_TOKEN" &&
      expires(s.expires_at)
    )
      return change(s, {
        phase: "ended",
        message: "This sign-in expired. Start it again.",
      });
    throw e;
  }
  const results = sessions.flatMap((v) => v.results?.item_add_results || []);
  const events = sessions.flatMap((v) => v.events || []);
  if (s.repair_id && events.some((e) => e.event_name === "HANDOFF")) {
    const item = (await listItems(p.budget)).find((i) => i.id === s.repair_id);
    if (!item) throw Error("Connection unavailable");
    const status = await sync(p, item, { force: true, repaired: true });
    if (status.status === "retry" || status.status === "changed") return s;
    if (status.status === "reconnect")
      return change(s, {
        phase: "ended",
        message:
          "Your bank still needs verification. Reopen this connection to continue.",
      });
    return complete(s, item.id);
  }
  if (!s.repair_id && results.length === 1) {
    const result = results[0];
    const existing = (await listItems(p.budget)).find(
      (v) =>
        v.lifecycle !== "disconnected" &&
        v.institution_id === result.institution.institution_id,
    );
    if (existing)
      return change(s, {
        phase: "ended",
        message:
          "This bank already has a connection. Select Reconnect on its existing entry.",
      });
    const claimed = await change(s, {
      phase: "exchanging",
      expires_at: new Date(Date.now() + 120_000).toISOString(),
    });
    if (!claimed) return session(p.budget);
    const token = await p.call<{ item_id: string; access_token: string }>(
      "/item/public_token/exchange",
      { public_token: result.public_token },
    );
    const record = {
      id: s.id,
      account_id: p.budget,
      item_id: token.item_id,
      client_user_id: p.owner,
      access_secret: sealedAccess(p.budget, token.item_id, token.access_token),
      institution_id: result.institution.institution_id,
      institution: result.institution.name,
    };
    // Persist the credential before making another bank request.
    for (let attempt = 0; ; attempt++) {
      const write = await db()
        .from("plaid_items")
        .upsert(record, { onConflict: "id", ignoreDuplicates: true });
      if (!write.error) break;
      if (attempt === 2)
        throw Error("The authorized connection needs recovery.");
    }
    return finishSavedItem(claimed);
  }
  if (
    expires(s.expires_at) ||
    sessions.some((v) => v.ended_at) ||
    events.some((e) => e.event_name === "EXIT")
  ) {
    return change(s, {
      phase: "ended",
      hosted_url: null,
      token_secret: null,
      message: endedMessage(events),
    });
  }
  return s;
}
export async function tick() {
  const storage = db(),
    now = new Date().toISOString();
  const active = checked(
    await storage
      .from("plaid_link_sessions")
      .select("*")
      .in("phase", ["open", "starting", "exchanging"]),
  );
  for (const s of active ?? []) {
    const p = await pilot(s.account_id);
    if (p) await finish(p, s).catch(() => {});
  }
  await finishDisconnects();
  const due = checked(
    await storage
      .from("plaid_items")
      .select("*")
      .eq("lifecycle", "active")
      .lte("next_check", now)
      .order("next_check")
      .limit(10),
  );
  for (const item of due ?? []) {
    const p = await pilot(item.account_id);
    if (!p) continue;
    // A bounded lease permits recovery after a stopped worker.
    const leased = checked(
      await storage
        .from("plaid_items")
        .update({
          next_check: new Date(Date.now() + 300_000).toISOString(),
          revision: crypto.randomUUID(),
        })
        .eq("id", item.id)
        .eq("revision", item.revision)
        .lte("next_check", now)
        .select("*")
        .maybeSingle(),
    );
    if (leased) await sync(p, leased);
  }
  await new NotificationService().sendPlaidAlerts();
}
