"use client";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { mutation, type Change } from "./model";

type Listener = (change: Change) => void;
interface Notifications {
  unread: number | null;
  countError: boolean;
  revision: number;
  refreshCount: () => void;
  pending: Map<number, Change["action"]>;
  change: (request: Change) => Promise<boolean>;
  subscribe: (listener: Listener) => () => void;
}
const Context = createContext<Notifications | null>(null);

export function useNotifications() {
  const notifications = useContext(Context);
  if (!notifications) throw new Error("Missing NotificationProvider");
  return notifications;
}

const failed = {
  all: "We couldn’t mark all notifications as read.",
  read: "We couldn’t mark this notification as read.",
  archive: "We couldn’t archive this notification.",
  restore: "We couldn’t restore this notification.",
};

/** The bell, inbox and open message belong to the same login, across all budgets. */
export function NotificationProvider({ children }: { children: ReactNode }) {
  const [{ unread, revision }, setCount] = useState<{ unread: number | null; revision: number }>({ unread: null, revision: 0 });
  const [countError, setCountError] = useState(false);
  const countRequest = useRef<AbortController | null>(null);
  const listeners = useRef(new Set<Listener>());
  const active = useRef(new Map<number, Change["action"]>());
  const [pending, setPending] = useState(new Map(active.current));
  const subscribe = useCallback((listener: Listener) => {
    listeners.current.add(listener);
    return () => { listeners.current.delete(listener); };
  }, []);

  const refreshCount = useCallback(async () => {
    countRequest.current?.abort();
    const request = new AbortController();
    countRequest.current = request;
    setCountError(false);
    try {
      const res = await fetch("/api/notifications/unread-count", { signal: request.signal, cache: "no-store" });
      if (request.signal.aborted) return;
      if (res.status === 401 || res.status === 403) setCount((old) => ({ unread: null, revision: old.revision + 1 }));
      if (!res.ok) throw new Error();
      const { count } = await res.json();
      if (!Number.isInteger(count)) throw new Error();
      // Only a change since the previous count invalidates an already loading list.
      if (!request.signal.aborted) setCount((old) => ({
        unread: count,
        revision: old.unread === null || old.unread === count ? old.revision : old.revision + 1,
      }));
    } catch {
      if (!request.signal.aborted) setCountError(true);
    }
  }, []);

  useEffect(() => {
    void refreshCount();
    const timer = setInterval(refreshCount, 30000);
    return () => { clearInterval(timer); countRequest.current?.abort(); };
  }, [refreshCount]);

  const change = useCallback(async (request: Change) => {
    // A bulk read conflicts with any row. Unrelated rows can still be handled independently.
    const key = request.action === "all" ? 0 : request.item.id;
    const busy = active.current;
    if (busy.has(key) || busy.has(0) || (!key && busy.size)) return false;
    busy.set(key, request.action);
    setPending(new Map(busy));
    try {
      const response = await fetch(...mutation(request));
      if (!response.ok) throw new Error();
      if (request.action === "all") {
        setCount((old) => ({ ...old, unread: 0 }));
        toast.success("All notifications marked as read.");
      } else {
        if (!request.item.is_read && !request.item.is_archived)
          setCount((old) => old.unread === null ? old : { ...old, unread: Math.max(0, old.unread - 1) });
        if (request.action === "archive") toast.success("Notification archived.");
        if (request.action === "restore") toast.success("Notification restored to your inbox.");
      }
      listeners.current.forEach((listener) => listener(request));
      void refreshCount();
      return true;
    } catch {
      toast.error(failed[request.action]);
      return false;
    } finally {
      busy.delete(key);
      setPending(new Map(busy));
    }
  }, [refreshCount]);

  return <Context.Provider value={{ unread, revision, countError, refreshCount, pending, change, subscribe }}>{children}</Context.Provider>;
}
