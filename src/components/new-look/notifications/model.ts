export interface InboxItem {
  id: number;
  title: string;
  message: string;
  is_read: boolean;
  is_archived: boolean;
  archived_at: string | null;
  created_at: string;
  budget_account_id: number | null;
  action_label: string | null;
  action_url: string | null;
  metadata?: { is_html?: boolean } | null;
}

export type Feed = { notifications: InboxItem[]; total: number };
export type Filter = "all" | "unread" | "archived";
export type Change = { action: "all" } | { action: "read" | "archive" | "restore"; item: InboxItem };
export const PAGE_SIZE = 25;

export function selection(params: Pick<URLSearchParams, "get">) {
  const value = params.get("filter");
  const filter: Filter = value === "unread" || value === "archived" ? value : "all";
  const page = Number(params.get("page"));
  return { filter, page: Number.isSafeInteger(page * PAGE_SIZE) && Number.isInteger(page) && page > 0 ? page : 1 };
}

export function inboxHref(filter: Filter, page: number, id?: number) {
  const query = new URLSearchParams();
  if (filter !== "all") query.set("filter", filter);
  if (page > 1) query.set("page", String(page));
  return "/new/notifications" + (id ? "/" + id : "") + (query.size ? "?" + query : "");
}

export function feedUrl(filter: Filter, page: number, limit = PAGE_SIZE) {
  const query = new URLSearchParams({ limit: String(limit), offset: String((page - 1) * limit) });
  if (filter === "unread") query.set("isRead", "false");
  if (filter === "archived") query.set("archived", "true");
  return "/api/notifications?" + query;
}

export function mutation(change: Change): [string, RequestInit] {
  if (change.action === "all") return ["/api/notifications/mark-all-read", { method: "POST" }];
  const url = "/api/notifications/" + change.item.id;
  if (change.action === "archive") return [url, { method: "DELETE" }];
  return [url, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(change.action === "read" ? { isRead: true } : { isArchived: false }),
  }];
}

/** Apply confirmed changes immediately, even if the request to refill the page fails. */
export function updateFeed(feed: Feed, filter: Filter, change: Change): Feed {
  if (change.action === "all" && filter === "unread") return { notifications: [], total: 0 };
  const remove = change.action === "archive" || change.action === "restore" || filter === "unread";
  const notifications = feed.notifications.flatMap((item) => {
    if (change.action !== "all" && item.id !== change.item.id) return [item];
    return remove ? [] : [{ ...item, is_read: true }];
  });
  return { notifications, total: feed.total - (feed.notifications.length - notifications.length) };
}
