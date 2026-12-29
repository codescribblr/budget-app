"use client";

import { useState } from "react";
import { Copy, KeyRound, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { AgentConnection } from "@/lib/agents/keys";
import { APP_NAME } from "@/lib/branding";

export type AgentKey = { connection: AgentConnection; secret: string; renewed?: boolean };

/** Its setup screen calls the header boxes Key and Value, so its values are labeled the same way. */
export const CODEX = "Codex";

export async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success("Copied");
  } catch {
    toast.error("We couldn’t copy it. Select it and copy it yourself.");
  }
}

/** Asks for a new key. Fails with something the owner can read. */
export async function requestKey(path: string, body?: object): Promise<AgentKey> {
  const problem = "We couldn’t make a key. Try again.";
  const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) }).catch(() => null);
  if (!response) throw new Error(problem);
  const answer = await response.json().catch(() => null);
  if (!response.ok || !answer?.secret) throw new Error((response.status < 500 && answer?.error) || problem);
  return answer;
}

export function GetKeyButton({ name, onKey, children }: { name: string; onKey: (key: AgentKey) => void; children: React.ReactNode }) {
  const [busy, setBusy] = useState(false);

  async function get() {
    if (busy) return;
    setBusy(true);
    try {
      onKey(await requestKey("/api/settings/agents", { name }));
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Button onClick={get} disabled={busy} aria-busy={busy}>
      {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <KeyRound className="h-4 w-4" aria-hidden />}
      {busy ? "Getting a key…" : children}
    </Button>
  );
}

function Value({ label, value, fixed }: { label: string; value: string; fixed?: boolean }) {
  return (
    <div className="space-y-1.5">
      <dt className="text-sm font-medium">{label}</dt>
      <dd className="flex items-start gap-2">
        <code className="min-w-0 flex-1 select-all break-all rounded-md border bg-muted px-3 py-2 text-sm">{value}</code>
        {!fixed && (
          <Button variant="outline" size="icon" onClick={() => copy(value)} aria-label={`Copy ${label}`}>
            <Copy className="h-4 w-4" aria-hidden />
          </Button>
        )}
      </dd>
    </div>
  );
}

/** Everything to type into the AI app, named the way its setup screen names it. The key can't be shown again. */
export function KeyValues({ agentKey, address, onClose }: { agentKey: AgentKey | null; address: string; onClose: () => void }) {
  if (!agentKey) return null;
  const { connection, secret, renewed } = agentKey;
  const codex = connection.name === CODEX;
  const until = connection.expires_at && new Date(connection.expires_at).toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" });
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      {/* A stray tap outside would lose the key for good. */}
      <DialogContent onInteractOutside={(event) => event.preventDefault()}>
        <DialogHeader>
          <DialogTitle>{renewed ? `New key for ${connection.name}` : `Put these in ${connection.name}`}</DialogTitle>
          <DialogDescription>
            {renewed
              ? "The old key no longer works. Put this in its place. You won’t be able to see it again."
              : "Copy each one across before you close this. You won’t be able to see the key again."}
          </DialogDescription>
        </DialogHeader>
        <dl className="min-w-0 space-y-4">
          {!renewed && (
            <>
              <Value label="Name" value={APP_NAME} />
              <Value label="Type" value="Streamable HTTP" fixed />
              <Value label="URL" value={address} />
              <Value label={codex ? "Headers, Key" : "Header name"} value="Authorization" />
            </>
          )}
          <Value label={codex ? "Headers, Value" : "Header value"} value={`Bearer ${secret}`} />
          {!codex && <Value label="Just the key, if that’s all it asks for" value={secret} />}
        </dl>
        <div className="space-y-2 text-sm text-muted-foreground">
          {codex && (
            <p>
              {renewed ? "In ChatGPT, open Settings, then MCP servers, and edit " + APP_NAME + ". " : "Leave Bearer token env var and the rest empty. "}
              Choose Save, then Restart.
            </p>
          )}
          <p>
            {connection.access === "read"
              ? "It can only read, and only this budget unless you choose more. You can change both under Connected agents. "
              : "It can do the same things as before. "}
            {until && `The key works until ${until}. `}
            Keep it private, like a password.
          </p>
        </div>
        <DialogFooter>
          <Button onClick={onClose}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
