import { describe, expect, it } from "vitest";
import { getNotificationPreview } from "@/lib/notification-utils";
import { feedUrl, inboxHref, mutation, selection, updateFeed, type InboxItem } from "./model";

const item: InboxItem = {
  id: 21, title: "Payment reminder", message: "Your payment is due tomorrow.",
  is_read: false, is_archived: false, archived_at: null, created_at: "2026-12-01T12:00:00Z",
  budget_account_id: 2, action_label: null, action_url: null,
};
const other = { ...item, id: 22 };
const inbox = { notifications: [item, other], total: 27 };

describe("notification navigation", () => {
  it("retains the filter and page through a message and back", () => {
    const url = new URL(inboxHref("archived", 3, 21), "https://example.test");
    expect(url.pathname).toBe("/new/notifications/21");
    const { filter, page } = selection(url.searchParams);
    expect(inboxHref(filter, page)).toBe("/new/notifications?filter=archived&page=3");
    expect(feedUrl(filter, page)).toBe("/api/notifications?limit=25&offset=50&archived=true");
  });
  it.each(["-2", "0", "NaN", "2.1", "99999999999999999"])("ignores invalid pages like %s", (page) => {
    const query = new URLSearchParams({ page, filter: "invalid" });
    expect(selection(query)).toEqual({ filter: "all", page: 1 });
  });
  it("requests unread messages and the short bell preview separately", () => {
    expect(feedUrl("unread", 2)).toBe("/api/notifications?limit=25&offset=25&isRead=false");
    expect(feedUrl("all", 1, 10)).toBe("/api/notifications?limit=10&offset=0");
    expect(inboxHref("all", 1)).toBe("/new/notifications");
  });
  it("separates paragraphs and list items in a plain-text preview", () => {
    expect(getNotificationPreview("<p>Hello <b>there</b>.</p><ul><li>One</li><li>Two</li></ul>")).toBe("Hello there. One Two");
  });
});

describe("confirmed changes in the bell and inbox", () => {
  it("removes read messages from Unread only and leaves unrelated rows intact", () => {
    const change = { action: "read", item } as const;
    expect(updateFeed(inbox, "unread", change)).toEqual({ notifications: [other], total: 26 });
    expect(updateFeed(inbox, "all", change)).toEqual({ notifications: [{ ...item, is_read: true }, other], total: 27 });
    expect(mutation(change)).toEqual(["/api/notifications/21", expect.objectContaining({ method: "PATCH", body: '{"isRead":true}' })]);
  });
  it("marks every page read and keeps inbox history", () => {
    expect(updateFeed(inbox, "unread", { action: "all" })).toEqual({ notifications: [], total: 0 });
    const next = updateFeed(inbox, "all", { action: "all" });
    expect(next.total).toBe(27);
    expect(next.notifications.every((row) => row.is_read)).toBe(true);
    expect(mutation({ action: "all" })).toEqual(["/api/notifications/mark-all-read", { method: "POST" }]);
  });
  it("archives without deleting history and restores from the last page", () => {
    expect(mutation({ action: "archive", item })).toEqual(["/api/notifications/21", { method: "DELETE" }]);
    expect(updateFeed(inbox, "all", { action: "archive", item })).toEqual({ notifications: [other], total: 26 });
    const archived = { ...item, is_archived: true, is_read: true };
    const restore = { action: "restore", item: archived } as const;
    expect(mutation(restore)).toEqual(["/api/notifications/21", expect.objectContaining({ method: "PATCH", body: '{"isArchived":false}' })]);
    expect(updateFeed({ notifications: [archived], total: 26 }, "archived", restore)).toEqual({ notifications: [], total: 25 });
  });
});
