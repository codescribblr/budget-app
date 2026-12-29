"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import type { AgentBudget } from "@/lib/agents/budgets";
import type { AgentConnection } from "@/lib/agents/keys";

/** Which of the owner's budgets one connected agent can use. `budgets` is every one they own. */
export function ChooseBudgets({ connection, budgets, onSaved, onClose }: {
  connection: AgentConnection;
  budgets: AgentBudget[];
  onSaved: (budgets: AgentBudget[]) => void;
  onClose: () => void;
}) {
  const before = connection.budgets.map(({ id }) => id);
  const [picked, setPicked] = useState(before);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const changed = picked.length !== before.length || picked.some((id) => !before.includes(id));

  async function save() {
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      const response = await fetch(`/api/settings/agents/${connection.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ budgetIds: picked }),
      });
      const answer = await response.json().catch(() => null);
      if (!response.ok) throw new Error(response.status < 500 ? answer?.error : undefined);
      onSaved(budgets.filter(({ id }) => picked.includes(id)));
    } catch (failed) {
      setError((failed as Error).message || "We couldn’t save that. Try again.");
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !saving) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Which budgets can {connection.name} use?</DialogTitle>
          <DialogDescription>
            It can do the same things in each one. With more than one, it has to say which budget it means every time, so
            they don’t get mixed up.
          </DialogDescription>
        </DialogHeader>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <fieldset disabled={saving} className="grid min-w-0 gap-2">
          <legend className="sr-only">Budgets</legend>
          {budgets.map(({ id, name }) => (
            <Label key={id} htmlFor={`agent-budget-${id}`} className="mb-0 flex min-h-11 cursor-pointer items-center gap-3 rounded-md border px-3 py-2 font-normal">
              <Checkbox
                id={`agent-budget-${id}`}
                checked={picked.includes(id)}
                onCheckedChange={(checked) => setPicked((ids) => (checked ? [...ids, id] : ids.filter((one) => one !== id)))}
              />
              <span className="min-w-0 break-words">{name}</span>
            </Label>
          ))}
        </fieldset>
        {!picked.length && <p className="text-sm text-muted-foreground">Choose at least one. To stop {connection.name} completely, use Disconnect.</p>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button onClick={save} disabled={saving || !changed || !picked.length} aria-busy={saving}>
            {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
            {saving ? "Saving…" : "Save"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
