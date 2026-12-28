"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Bot, Copy, Loader2, Unplug } from "lucide-react";
import { toast } from "sonner";
import { ContentLoading } from "@/components/new-look/page-skeleton";
import { useResourceVersion } from "@/components/new-look/use-resource-version";
import { PremiumFeatureGate } from "@/components/subscription/PremiumFeatureGate";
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
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { OptionToggle } from "@/components/ui/option-toggle";
import { useAccountPermissions } from "@/hooks/use-account-permissions";
import { useInterfacePath } from "@/hooks/use-interface-path";
import { APP_NAME, APP_URL } from "@/lib/branding";
import { freshFetch } from "@/lib/view-freshness";

const ADDRESS = new URL("/mcp", process.env.NEXT_PUBLIC_APP_URL || APP_URL).toString();

const GUIDES = [
  {
    name: "ChatGPT",
    steps: [
      "On a computer, open chatgpt.com/plugins, press +, then choose Add custom MCP server. If it isn’t there, your ChatGPT plan or workspace doesn’t allow it.",
      `Name it ${APP_NAME} and paste the address as the server URL.`,
      "Under Authentication, pick OAuth. Accept the warning, then choose Create as a plugin.",
      "Sign in when it asks, allow it here, then install the plugin.",
      `In a chat, type @ and pick ${APP_NAME}.`,
    ],
  },
  {
    name: "Claude",
    steps: [
      "On claude.ai, open Customize, then Connectors.",
      "Choose Add, then Add custom connector, and paste the address.",
      `Pick OAuth if it asks how to sign in, then choose Connect and allow it here.`,
      "In a chat, press +, then Connectors, and turn it on.",
    ],
  },
  {
    name: "Gemini",
    steps: [
      "On a computer, open gemini.google.com with a personal Google account. Work accounts can’t do this.",
      "Open Settings, then Connected Apps. It may be under Personal Intelligence.",
      "Under Custom apps, choose Add a custom app and paste the address.",
      "Choose Next and allow it here. It then works in the mobile app too.",
    ],
  },
  {
    name: "Grok",
    steps: [
      "Open grok.com/connectors.",
      "Choose New Connector, then Custom, and paste the address.",
      "Sign in when it asks, and allow it here.",
      `Grok Bot is set up on its own. Tell it: “Add a custom MCP server called ${APP_NAME} at ${ADDRESS}”.`,
    ],
  },
];

type Connection = { id: string; name: string; host: string; created_at: string; last_used_at: string | null; can_write: boolean };

const day = (value: string) =>
  new Date(value).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

function Connections() {
  const { isOwner, isLoading: checkingOwner } = useAccountPermissions();
  const interfacePath = useInterfacePath();
  const version = useResourceVersion("settings");
  const [connections, setConnections] = useState<Connection[]>();
  const [failed, setFailed] = useState(false);
  const [target, setTarget] = useState<Connection | null>(null);
  const [disconnecting, setDisconnecting] = useState(false);
  const [asking, setAsking] = useState<Connection | null>(null);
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
  }, [isOwner, load, version]);

  async function setAccess(item: Connection, canWrite: boolean) {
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
                    {item.host} · Connected {day(item.created_at)}
                    {item.last_used_at ? ` · Last used ${day(item.last_used_at)}` : " · Not used yet"}
                  </p>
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
      <AlertDialog open={!!target} onOpenChange={(open) => { if (!open && !disconnecting) setTarget(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Disconnect {target?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              It loses access to this budget right away. To use it again, connect it again from the agent.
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

export default function AiAgentsSettings() {
  const interfacePath = useInterfacePath();

  async function copy() {
    try {
      await navigator.clipboard.writeText(ADDRESS);
      toast.success("Address copied");
    } catch {
      toast.error("We couldn’t copy it. Select the address and copy it yourself.");
    }
  }

  return (
    <PremiumFeatureGate
      featureName="AI agents"
      featureDescription="Ask ChatGPT, Claude, Gemini or Grok about your budget, or have it make changes for you."
    >
      <div className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><Bot className="h-5 w-5" aria-hidden /> Connect an agent</CardTitle>
            <CardDescription>
              Paste this address into your AI app, then sign in, choose a budget, and choose whether it can only read or
              also make changes. What it reads is sent to the company that runs it.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="flex flex-wrap items-center gap-3">
              <code className="min-w-0 flex-1 basis-56 select-all break-all rounded-md border bg-muted px-3 py-2 text-sm">{ADDRESS}</code>
              <Button onClick={copy}><Copy className="h-4 w-4" aria-hidden /> Copy</Button>
            </div>
            <div className="divide-y rounded-lg border">
              {GUIDES.map((guide) => (
                <details key={guide.name} name="agent-guide" className="px-4 py-3">
                  <summary className="cursor-pointer font-medium">{guide.name}</summary>
                  <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm text-muted-foreground">
                    {guide.steps.map((step) => <li key={step} className="break-words">{step}</li>)}
                  </ol>
                </details>
              ))}
              <details name="agent-guide" className="px-4 py-3">
                <summary className="cursor-pointer font-medium">Something else</summary>
                <p className="mt-3 text-sm text-muted-foreground">
                  Any agent that takes an MCP server address works the same way. If yours asks for a key instead of
                  letting you sign in, create one in{" "}
                  <Link href={interfacePath("/settings/api-keys")} className="text-primary underline">API access</Link>{" "}
                  and use it as a bearer token.
                </p>
              </details>
            </div>
            <p className="text-sm text-muted-foreground">
              Then try: “How much did we spend eating out last month?” If it can make changes: “Find purchases in the wrong
              envelope and move them.”
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Connected agents</CardTitle></CardHeader>
          <CardContent><Connections /></CardContent>
        </Card>
      </div>
    </PremiumFeatureGate>
  );
}
