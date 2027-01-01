"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Settings } from "lucide-react";
import { PageHeading } from "../common";
import { inboxHref, selection, type Filter } from "./model";
import { useNotifications } from "./provider";
import { MarkAllRead, NotificationRows } from "./rows";

export function NotificationInbox() {
  const router = useRouter();
  const params = useSearchParams();
  const { unread } = useNotifications();
  const [{ filter, page }, setView] = useState(() => selection(params));
  useEffect(() => { setView(selection(params)); }, [params]);

  function show(filter: Filter, page = 1) {
    setView({ filter, page });
    router.replace(inboxHref(filter, page), { scroll: false });
  }

  return (
    <div className="nl-inbox">
      <PageHeading eyebrow="All budgets" title="Notifications" description="Review alerts and reminders from all your budgets.">
        <Link className="nl-secondary" href="/new/settings/notifications"><Settings size={16} /> Notification settings</Link>
      </PageHeading>
      <div className="nl-inbox-toolbar">
        <div className="nl-tabs" role="group" aria-label="Show notifications">
          {(["all", "unread", "archived"] as const).map((key) => (
            <button key={key} aria-pressed={filter === key} aria-label={key === "unread" && unread !== null ? "Unread (" + unread + ")" : undefined}
              className={filter === key ? "active" : ""} onClick={() => show(key)}>
              {key === "all" ? "Inbox" : key === "archived" ? "Archived" : "Unread"}
              {key === "unread" && unread !== null && <span className="nl-tag">{unread}</span>}
            </button>
          ))}
        </div>
        {filter !== "archived" && <MarkAllRead />}
      </div>
      <section className="nl-list" aria-label="Notifications">
        <NotificationRows key={filter + page} filter={filter} page={page} onPage={(next) => show(filter, next)} />
      </section>
    </div>
  );
}
