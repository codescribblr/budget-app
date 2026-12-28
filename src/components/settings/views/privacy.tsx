"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { APP_NAME } from "@/lib/branding";
import { usageTurned } from "@/lib/usage/client";

async function ask(on?: boolean): Promise<boolean> {
  const response = await fetch("/api/usage", on === undefined ? { cache: "no-store" } : {
    method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ on }),
  });
  const reply = await response.json().catch(() => null);
  if (!response.ok || typeof reply?.on !== "boolean") throw new Error();
  return reply.on;
}

export default function PrivacySettingsPage() {
  const [on, setOn] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<"load" | "save" | null>(null);
  const [attempt, setAttempt] = useState(0);
  const busy = useRef(false);

  useEffect(() => {
    let current = true;
    setProblem(null);
    ask().then((value) => { if (current) setOn(value); }).catch(() => { if (current) setProblem("load"); });
    return () => { current = false; };
  }, [attempt]);

  async function choose(next: boolean) {
    if (busy.current || on === null) return;
    busy.current = true;
    setSaving(true); setProblem(null); setOn(next);
    try {
      const saved = await ask(next);
      setOn(saved);
      usageTurned(saved);
    } catch {
      setOn(!next);
      setProblem("save");
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <div data-slot="settings-intro">
        <h1 className="flex items-center gap-2 text-2xl font-bold md:text-3xl"><ShieldCheck className="h-8 w-8 text-primary" />Privacy</h1>
        <p className="mt-1 text-muted-foreground">See what we record about how you use {APP_NAME}, and turn it off any time.</p>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>How you use {APP_NAME}</CardTitle>
          <CardDescription>We note which pages and tools get used, so we know what to fix and what to build next.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-6 rounded-lg border p-4">
            <label htmlFor="share-usage" className="min-w-0">
              <span className="block font-medium">Share which pages and tools I use</span>
              <span className="mt-1 block text-sm text-muted-foreground">This is only about you, not the other people in your budget. Turning it off also deletes what we’ve recorded.</span>
            </label>
            {on === null
              ? problem ? <Button variant="outline" size="sm" onClick={() => setAttempt((count) => count + 1)}>Try again</Button> : <Skeleton className="h-5 w-9 shrink-0 rounded-full motion-reduce:animate-none" />
              : <Switch id="share-usage" checked={on} aria-busy={saving} aria-disabled={saving} className={saving ? "shrink-0 opacity-60" : "shrink-0"} onCheckedChange={(next) => void choose(next)} />}
          </div>
          <p role={problem ? "alert" : "status"} className="text-sm empty:hidden">
            {problem === "load" ? "We couldn’t load your choice." : problem === "save" ? "We couldn’t save that, so nothing changed. Try again." : saving ? "Saving…" : ""}
          </p>
          <div className="grid gap-6 text-sm sm:grid-cols-2">
            <div>
              <h3 className="font-medium">What we record</h3>
              <ul className="mt-2 list-disc space-y-1.5 pl-5 text-muted-foreground">
                <li>The page you opened, like Envelopes or Transactions</li>
                <li>The envelope you opened, by its number and not its name</li>
                <li>The tool you used, like moving money or adding a transaction</li>
                <li>When it was, which budget you were in, and if you were on a phone or a desktop</li>
              </ul>
            </div>
            <div>
              <h3 className="font-medium">What’s never in these records</h3>
              <ul className="mt-2 list-disc space-y-1.5 pl-5 text-muted-foreground">
                <li>Amounts or balances</li>
                <li>Names of envelopes, accounts or stores</li>
                <li>Searches, notes or messages to the assistant</li>
                <li>Anything else you type</li>
              </ul>
            </div>
          </div>
          <p className="text-sm text-muted-foreground">
            We keep these records in our own database and delete them after 13 months. Other people in your budget can’t see yours. The people who run {APP_NAME} see totals, without names. There’s more in our <Link href="/privacy" className="underline underline-offset-4">privacy policy</Link>.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
