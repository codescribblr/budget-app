"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { formatDistanceToNow } from "date-fns";
import { Archive, ArchiveRestore, CheckCheck, Check, ChevronLeft, ChevronRight, Inbox, LoaderCircle } from "lucide-react";
import { freshFetch } from "@/lib/view-freshness";
import { getNotificationPreview } from "@/lib/notification-utils";
import { BudgetLabel } from "../budgets/label";
import { useResourceVersion } from "../use-resource-version";
import { feedUrl, inboxHref, PAGE_SIZE, updateFeed, type Feed, type Filter, type InboxItem } from "./model";
import { useNotifications } from "./provider";
import { InboxRowsSkeleton } from "./skeleton";

export function MarkAllRead() {
  const { unread, pending, change, countError, refreshCount } = useNotifications();
  if (countError) return <button className="nl-secondary" onClick={refreshCount}>Retry unread count</button>;
  if (!unread) return null;
  const saving = pending.has(0);
  return (
    <button className="nl-secondary" disabled={pending.size > 0} aria-busy={saving} onClick={() => change({ action: "all" })}>
      <CheckCheck size={16} /> {saving ? "Marking all read…" : "Mark all read"}
    </button>
  );
}

export function MessageTime({ item, archived = false }: { item: InboxItem; archived?: boolean }) {
  const date = new Date((archived && item.archived_at) || item.created_at);
  return (
    <span className="nl-message-time">
      <BudgetLabel budgetId={item.budget_account_id} />
      <time dateTime={date.toISOString()} title={date.toLocaleString()}>
        {archived && item.archived_at ? "Archived " : ""}
        {formatDistanceToNow(date, { addSuffix: true })}
      </time>
    </span>
  );
}

export function RowAction({ item, action, text = false }: {
  item: InboxItem; action: "read" | "archive" | "restore"; text?: boolean;
}) {
  const { pending, change } = useNotifications();
  const [Icon, label, progress] = ({
    read: [Check, "Mark as read", "Marking as read…"],
    archive: [Archive, "Archive", "Archiving…"],
    restore: [ArchiveRestore, "Restore to inbox", "Restoring…"],
  } as const)[action];
  const saving = pending.get(item.id) === action;
  return (
    <button className={text ? "nl-secondary" : "nl-icon-button"} disabled={pending.has(item.id) || pending.has(0)}
      aria-busy={saving} title={saving ? progress : label} aria-label={text ? undefined : (saving ? progress : label) + " · " + item.title}
      onClick={() => change({ item, action })}>
      {saving ? <LoaderCircle size={17} className="motion-safe:animate-spin" /> : <Icon size={17} />}
      {text && (saving ? progress : label)}
    </button>
  );
}

const empty = {
  all: ["Your inbox is empty", "New notifications will appear here."],
  unread: ["You’re all caught up", "You have no unread notifications."],
  archived: ["No archived notifications", "You can restore messages you archive here."],
};

interface RowProps {
  filter: Filter;
  page: number;
  preview?: boolean;
  onOpen?: () => void;
  onPage?: (page: number) => void;
}

/** The bell and inbox share the same rows. Remount for a new filter or page only. */
export function NotificationRows({ filter, page, preview, onOpen, onPage }: RowProps) {
  const { subscribe, revision } = useNotifications();
  const version = useResourceVersion("settings");
  const [feed, setFeed] = useState<Feed>();
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const url = feedUrl(filter, page, preview ? 10 : PAGE_SIZE);
  const pages = feed ? Math.max(1, Math.ceil(feed.total / PAGE_SIZE)) : null;

  useEffect(() => {
    const request = new AbortController();
    setError(false);
    async function load() {
      try {
        const res = await (preview ? fetch : freshFetch)(url, { cache: "no-store", signal: request.signal });
        if (request.signal.aborted) return;
        if (res.status === 401 || res.status === 403) setFeed(undefined);
        if (!res.ok) throw new Error();
        const data: Feed = await res.json();
        if (!Array.isArray(data.notifications) || !Number.isInteger(data.total)) throw new Error();
        if (!request.signal.aborted) setFeed(data);
      } catch {
        if (!request.signal.aborted) setError(true);
      }
    }
    void load();
    const stop = subscribe((change) => {
      request.abort();
      setFeed((current) => current && updateFeed(current, filter, change));
      setRetry((n) => n + 1);
    });
    return () => { request.abort(); stop(); };
  }, [url, filter, preview, subscribe, retry, version, revision]);

  useEffect(() => {
    if (pages !== null && page > pages) onPage?.(pages);
  }, [page, pages, onPage]);

  const archived = filter === "archived";
  return (
    <>
      {error && <div role="alert" className="nl-inbox-error">
        {feed ? "We couldn’t refresh these notifications." : "We couldn’t load your notifications."}
        <button className="nl-secondary" onClick={() => setRetry((n) => n + 1)}>Try again</button>
      </div>}
      {!feed || (pages && page > pages) ? (
        !error && <InboxRowsSkeleton preview={preview} />
      ) : !feed.notifications.length ? (
        <div className="nl-inbox-empty">
          <Inbox size={26} /><strong>{empty[filter][0]}</strong><p>{empty[filter][1]}</p>
        </div>
      ) : (
        <>
          <ul className="nl-inbox-rows">
            {feed.notifications.map((item) => {
              const isNew = !item.is_read && !archived;
              return (
                <li key={item.id} data-unread={isNew}>
                  <Link href={inboxHref(filter, page, item.id)} onClick={onOpen} className="nl-message-link">
                    <strong>{isNew && <span className="nl-unread-dot"><span className="sr-only">Unread · </span></span>}{item.title}</strong>
                    <span>{getNotificationPreview(item.message, preview ? 100 : 150)}</span>
                    <MessageTime item={item} archived={archived} />
                  </Link>
                  <div className="nl-row-actions">
                    {isNew && !preview && <RowAction item={item} action="read" />}
                    <RowAction item={item} action={archived ? "restore" : "archive"} />
                  </div>
                </li>
              );
            })}
          </ul>
          {!preview && pages && (
            <footer className="nl-inbox-paging">
              <span>{1 + (page - 1) * PAGE_SIZE}–{(page - 1) * PAGE_SIZE + feed.notifications.length} of {feed.total}</span>
              {pages > 1 && <div>
                <button className="nl-icon-button" aria-label="Previous page" disabled={page === 1} onClick={() => onPage?.(page - 1)}><ChevronLeft size={18} /></button>
                Page {page} of {pages}
                <button className="nl-icon-button" aria-label="Next page" disabled={page === pages} onClick={() => onPage?.(page + 1)}><ChevronRight size={18} /></button>
              </div>}
            </footer>
          )}
        </>
      )}
    </>
  );
}
