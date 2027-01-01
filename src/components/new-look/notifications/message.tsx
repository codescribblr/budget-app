"use client";
import { createElement, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { notificationActionHref } from "@/lib/notification-utils";
import { freshFetch } from "@/lib/view-freshness";
import { useResourceVersion } from "../use-resource-version";
import { inboxHref, selection, type InboxItem } from "./model";
import { useNotifications } from "./provider";
import { MessageTime, RowAction } from "./rows";
import { MessageSkeleton } from "./skeleton";

// Render the formatting supported by the announcement editor. Never copy event handlers or styles.
const formatting = new Set(["p", "strong", "b", "em", "i", "u", "s", "br", "blockquote", "ul", "ol", "li", "h2", "h3", "hr", "pre", "code"]);

function Announcement({ item }: { item: InboxItem }) {
  const template = document.createElement("template");
  template.innerHTML = item.message;
  function content(node: Node): ReactNode {
    return Array.from(node.childNodes, (child, key): ReactNode => {
      if (!(child instanceof Element)) return child.nodeType === Node.TEXT_NODE ? child.textContent : null;
      const tag = child.localName;
      if (["script", "style", "iframe", "object", "svg"].includes(tag)) return null;
      if (tag === "a") {
        const href = notificationActionHref({ ...item, action_url: child.getAttribute("href") }, location.origin);
        if (href) return <Link key={key} href={href}>{content(child)}</Link>;
      }
      if (!formatting.has(tag)) return content(child);
      return createElement(tag, { key }, tag === "br" || tag === "hr" ? undefined : content(child));
    });
  }
  return <div className="nl-announcement">{content(template.content)}</div>;
}

export function NotificationMessage() {
  const { id } = useParams<{ id: string }>();
  return <Message key={id} id={id} />;
}

function Message({ id }: { id: string }) {
  const { filter, page } = selection(useSearchParams());
  const { subscribe, change, revision } = useNotifications();
  const [item, setItem] = useState<InboxItem>();
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const version = useResourceVersion("settings");

  useEffect(() => {
    if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id))) {
      setError("We couldn’t find that notification.");
      return;
    }
    const request = new AbortController();
    let loading = true;
    setError("");
    async function load() {
      try {
        const res = await freshFetch("/api/notifications/" + id, { signal: request.signal });
        if (request.signal.aborted) return;
        if ([401, 403, 404].includes(res.status)) setItem(undefined);
        if (res.status === 404) {
          setError("We couldn’t find that notification.");
          return;
        }
        if (!res.ok) throw new Error();
        const { notification }: { notification: InboxItem } = await res.json();
        if (String(notification.id) !== id) throw new Error();
        if (request.signal.aborted) return;
        loading = false;
        setItem(notification);
        // Only the mounted message marks itself read. Prefetching a link must never do this.
        if (!notification.is_read && !notification.is_archived)
          void change({ action: "read", item: notification });
      } catch {
        if (!request.signal.aborted) setError("We couldn’t load this notification.");
      }
    }
    void load();
    const stop = subscribe((update) => {
      if (update.action !== "all" && String(update.item.id) !== id) return;
      // A refresh that started before this change may still carry the old status.
      if (loading) {
        request.abort();
        setRetry((n) => n + 1);
      }
      setItem((current) => current && {
        ...current, is_read: true,
        is_archived: update.action === "archive" || (update.action !== "restore" && current.is_archived),
      });
    });
    return () => { request.abort(); stop(); };
  }, [id, subscribe, change, retry, version, revision]);

  const href = item && notificationActionHref(item, location.origin);
  return (
    <div className="nl-inbox nl-open-message">
      <Link className="nl-message-back" href={inboxHref(filter, page)}><ArrowLeft size={16} /> Back to notifications</Link>
      {error && <div role="alert" className="nl-inbox-error">
        {error} <button className="nl-secondary" onClick={() => setRetry((n) => n + 1)}>Try again</button>
      </div>}
      {item ? (
        <article className="nl-panel">
          <header>
            <div>
              <p className="nl-eyebrow">{item.is_archived ? "Archived" : "Notification"}</p>
              <h1>{item.title}</h1>
              <MessageTime item={item} />
            </div>
            <div className="nl-row-actions">
              {!item.is_read && !item.is_archived && <RowAction item={item} action="read" text />}
              <RowAction item={item} action={item.is_archived ? "restore" : "archive"} text />
            </div>
          </header>
          {item.metadata?.is_html ? <Announcement item={item} /> : <div className="nl-message-text">{item.message}</div>}
          {href && <Link href={href} className="nl-primary">{item.action_label || "View"} <ArrowRight size={16} /></Link>}
        </article>
      ) : !error && <MessageSkeleton />}
    </div>
  );
}
