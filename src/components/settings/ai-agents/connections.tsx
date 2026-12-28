"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { KeyRound, Loader2, Unplug } from "lucide-react";
import { toast } from "sonner";
import { ContentLoading } from "@/components/new-look/page-skeleton";
import { useResourceVersion } from "@/components/new-look/use-resource-version";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { OptionToggle } from "@/components/ui/option-toggle";
import { useAccountPermissions } from "@/hooks/use-account-permissions";
import { useInterfacePath } from "@/hooks/use-interface-path";
import type { AgentConnection } from "@/lib/agents/keys";
import { agentSource } from "@/lib/agents/source";
import { freshFetch } from "@/lib/view-freshness";
import { requestKey, type AgentKey } from "./agent-key";

/** Says the year once it isn't this one, because a key can be a year old. */
const day = (value: string) => {
  const when = new Date(value);
  const year = when.getFullYear() === new Date().getFullYear() ? undefined : "numeric";
  return when.toLocaleString(undefined, { month: "short", day: "numeric", year, hour: "numeric", minute: "2-digit" });
};

const expired = (item: AgentConnection) => !!item.expires_at && Date.parse(item.expires_at) <= Date.now();

/** An expiry can be a year away, so it needs the year. */
const date = (value: string) => new Date(value).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });

const SOON_DAYS = 14;

/** When a key stops working, louder as it gets close. */
function KeyExpiry({ expires }: { expires: string }) {
  const daysLeft = (Date.parse(expires) - Date.now()) / 86_400_000;
  if (daysLeft <= 0) return <p className="text-sm font-medium text-destructive">Its key expired on {date(expires)}. Get a new one to use it again.</p>;
  if (daysLeft <= SOON_DAYS) return <p className="theme-text-warning text-sm font-medium text-amber-700 dark:text-amber-400">Its key expires on {date(expires)}.</p>;
  return <p className="text-sm text-muted-foreground">Key works until {date(expires)}</p>;
}

/** `changes` goes up when a key is made elsewhere on the page. `onKey` shows the new values. */
export function Connections({ changes, onKey }: { changes: number; onKey: (key: AgentKey) => void }) {
  const { isOwner, isLoading: checkingOwner } = useAccountPermissions();
  const interfacePath = useInterfacePath();
  const version = useResourceVersion("settings");
  const [connections, setConnections] = useState<AgentConnection[]>();
  const [failed, setFailed] = useState(false);
  const [target, setTarget] = useState<AgentConnection | null>(null);
  const [disconnecting, setDisconnecting] = useState(false);
  const [asking, setAsking] = useState<AgentConnection | null>(null);
  const [renewing, setRenewing] = useState<AgentConnection | null>(null);
  const [gettingKey, setGettingKey] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const response = await freshFetch("/api/settings/agents");
      if (!response.ok) throw new Error("Could not load agents");
      setConnections((await response.json()).connections);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    if (isOwner) void load();
  }, [isOwner, load, version, changes]);

  async function setAccess(item: AgentConnection, canWrite: boolean) {
    if (saving) return;
    setSaving(item.id);
    try {
      const response = await fetch(`/api/settings/agents/${item.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ canWrite }),
      });
      if (!response.ok) throw new Error("Could not change access");
      setConnections((list) => list?.map((one) => (one.id === item.id ? { ...one, can_write: canWrite } : one)));
      toast.success(canWrite ? `${item.name} can make changes now. Start a new chat with it.` : `${item.name} can only read now`);
      setAsking(null);
    } catch {
      toast.error(`We couldn’t change what ${item.name} can do. Try again.`);
    } finally {
      setSaving(null);
    }
  }

  async function renew(item: AgentConnection) {
    if (gettingKey) return;
    setGettingKey(item.id);
    try {
      const key = await requestKey(`/api/settings/agents/${item.id}/key`);
      setConnections((list) => list?.map((one) => (one.id === item.id ? key.connection : one)));
      setRenewing(null);
      onKey({ ...key, renewed: true });
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setGettingKey(null);
    }
  }

  async function disconnect() {
    if (!target || disconnecting) return;
    setDisconnecting(true);
    try {
      const response = await fetch(`/api/settings/api-keys/${target.id}`, { method: "DELETE" });
      // 404 means it was already disconnected somewhere else.
      if (!response.ok && response.status !== 404) throw new Error("Could not disconnect");
      setConnections((list) => list?.filter((item) => item.id !== target.id));
      toast.success(`${target.name} can no longer use this budget`);
      setTarget(null);
    } catch {
      toast.error(`We couldn’t disconnect ${target.name}. Try again.`);
    } finally {
      setDisconnecting(false);
    }
  }

  if (!checkingOwner && !isOwner) {
    return <p className="text-sm text-muted-foreground">Only the budget’s owner can connect or disconnect AI agents.</p>;
  }
  return (
    <>
      {failed && (
        <div role="alert" className="mb-3 flex flex-wrap items-center gap-3 text-sm">
          <p>We couldn’t {connections ? "refresh" : "load"} your connected agents.</p>
          <Button variant="outline" size="sm" onClick={load}>Try again</Button>
        </div>
      )}
      {connections ? (
        connections.length ? (
          <ul className="divide-y">
            {connections.map((item) => (
              <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                <div className="min-w-0">
                  <p className="font-medium break-words">{item.name}</p>
                  <p className="text-sm text-muted-foreground break-words">
                    {agentSource(item.host)} · Connected {day(item.created_at)}
                    {item.last_used_at ? ` · Last used ${day(item.last_used_at)}` : " · Not used yet"}
                  </p>
                  {item.has_key && item.expires_at && <KeyExpiry expires={item.expires_at} />}
                </div>
                <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
                  <div className="flex items-center gap-2">
                    <OptionToggle
                      id={`write-${item.id}`}
                      checked={item.can_write}
                      disabled={!!saving}
                      aria-busy={saving === item.id}
                      aria-describedby={`write-${item.id}-now`}
                      onCheckedChange={(on) => (on ? setAsking(item) : void setAccess(item, false))}
                    />
                    <Label htmlFor={`write-${item.id}`} className="mb-0 font-normal">Can make changes</Label>
                    <span id={`write-${item.id}-now`} className="sr-only">{item.can_write ? "It can read and change this budget" : "It can only read this budget"}</span>
                  </div>
                  {item.has_key && (
                    <Button
                      variant={expired(item) ? "default" : "outline"}
                      size="sm"
                      disabled={!!gettingKey}
                      aria-busy={gettingKey === item.id}
                      onClick={() => (expired(item) ? void renew(item) : setRenewing(item))}
                    >
                      {gettingKey === item.id ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <KeyRound className="h-4 w-4" aria-hidden />}
                      Get a new key
                    </Button>
                  )}
                  <Button variant="outline" size="sm" onClick={() => setTarget(item)}>
                    <Unplug className="h-4 w-4" aria-hidden /> Disconnect
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">Nothing is connected yet. Agents you allow will show up here.</p>
        )
      ) : (
        !failed && (
          <ContentLoading label="Loading connected agents">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Loading connected agents" />
          </ContentLoading>
        )
      )}
      {isOwner && (
        <p className="mt-4 border-t pt-4 text-sm text-muted-foreground">
          See everything they changed, and what it was before, in{" "}
          <Link href={interfacePath("/settings/ai-activity")} className="text-primary underline">AI activity</Link>.
        </p>
      )}
      <AlertDialog open={!!asking} onOpenChange={(open) => { if (!open && !saving) setAsking(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Let {asking?.name} make changes?</AlertDialogTitle>
            <AlertDialogDescription>
              It will be able to change transactions, envelopes, balances, income and goals, move money between
              envelopes, and upload statements. It can’t delete anything or move real money. Every change is kept in AI
              activity. You can switch this off any time.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={!!saving}>Keep it read-only</AlertDialogCancel>
            <Button onClick={() => asking && void setAccess(asking, true)} disabled={!!saving} aria-busy={!!saving}>
              {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
              {saving ? "Saving…" : "Allow changes"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={!!renewing} onOpenChange={(open) => { if (!open && !gettingKey) setRenewing(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Get a new key for {renewing?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              The key it uses now stops working right away. {renewing?.name} can’t open this budget again until you put
              the new key in it.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={!!gettingKey}>Keep the old key</AlertDialogCancel>
            <Button onClick={() => renewing && void renew(renewing)} disabled={!!gettingKey} aria-busy={!!gettingKey}>
              {gettingKey && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
              {gettingKey ? "Getting a key…" : "Get a new key"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={!!target} onOpenChange={(open) => { if (!open && !disconnecting) setTarget(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Disconnect {target?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              It loses access to this budget right away. To use it again,{" "}
              {target?.has_key ? "get another key here" : "connect it again from the agent"}.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={disconnecting}>Keep it</AlertDialogCancel>
            <Button variant="destructive" onClick={disconnect} disabled={disconnecting} aria-busy={disconnecting}>
              {disconnecting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
              {disconnecting ? "Disconnecting…" : "Disconnect"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
