"use client";
import { useState } from "react";
import Link from "next/link";
import { Bell, Settings } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { useNotifications } from "./provider";
import { MarkAllRead, NotificationRows } from "./rows";

export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const { unread } = useNotifications();
  const close = () => setOpen(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm" className="relative" aria-label={unread ? `Notifications (${unread} unread)` : "Notifications"}>
          <Bell size={18} />
          {!!unread && <span className="nl-bell-count">{unread > 9 ? "9+" : unread}</span>}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="nl-bell-panel" align="end" collisionPadding={8} aria-label="Recent notifications">
        <header><strong>Notifications</strong><MarkAllRead /></header>
        <div className="nl-bell-list">
          <NotificationRows filter="all" page={1} preview onOpen={close} />
        </div>
        <footer>
          <Link href="/new/notifications" onClick={close}>View all notifications</Link>
          <Link className="nl-icon-button" aria-label="Notification settings" title="Notification settings" href="/new/settings/notifications" onClick={close}><Settings size={17} /></Link>
        </footer>
      </PopoverContent>
    </Popover>
  );
}
