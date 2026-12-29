"use client";

import { useState } from "react";
import { Bot, Copy } from "lucide-react";
import { CODEX, copy, GetKeyButton, KeyValues, type AgentKey } from "@/components/settings/ai-agents/agent-key";
import { Connections } from "@/components/settings/ai-agents/connections";
import { PremiumFeatureGate } from "@/components/subscription/PremiumFeatureGate";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAccountPermissions } from "@/hooks/use-account-permissions";
import { APP_NAME, APP_URL } from "@/lib/branding";

const ADDRESS = new URL("/mcp", process.env.NEXT_PUBLIC_APP_URL || APP_URL).toString();

const GUIDES = [
  {
    name: "ChatGPT desktop app and Codex",
    keyFor: CODEX,
    steps: [
      "In the app, open Settings, then MCP servers, then Add server.",
      `Name it ${APP_NAME}, choose Streamable HTTP, and paste the address as the URL. Leave the rest empty.`,
      "Choose Save, then Restart.",
      `Choose Authenticate next to ${APP_NAME} in the list, then sign in and allow it here.`,
      "In a chat, type /mcp to check that it’s connected.",
    ],
  },
  {
    name: "ChatGPT on the web",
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

export default function AiAgentsSettings() {
  const { isOwner } = useAccountPermissions();
  const [shown, setShown] = useState<AgentKey | null>(null);
  const [made, setMade] = useState(0);
  const [otherApp, setOtherApp] = useState("");

  function showNew(key: AgentKey) {
    setShown(key);
    setMade((count) => count + 1);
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
              Paste this address into your AI app, then sign in, choose which budgets it can use, and choose whether it can
              only read or also make changes. What it reads is sent to the company that runs it.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="flex flex-wrap items-center gap-3">
              <code className="min-w-0 flex-1 basis-56 select-all break-all rounded-md border bg-muted px-3 py-2 text-sm">{ADDRESS}</code>
              <Button onClick={() => copy(ADDRESS)}><Copy className="h-4 w-4" aria-hidden /> Copy</Button>
            </div>
            <div className="divide-y rounded-lg border">
              {GUIDES.map((guide) => (
                <details key={guide.name} name="agent-guide" className="px-4 py-3">
                  <summary className="cursor-pointer font-medium">{guide.name}</summary>
                  <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm text-muted-foreground">
                    {guide.steps.map((step) => <li key={step} className="break-words">{step}</li>)}
                  </ol>
                  {guide.keyFor && isOwner && (
                    <div className="mt-4 space-y-3 border-t pt-4">
                      <p className="text-sm text-muted-foreground">
                        No Authenticate button, or it doesn’t work? Use a key instead. You’ll get everything to enter on the
                        Add server screen.
                      </p>
                      <GetKeyButton name={guide.keyFor} onKey={showNew}>Get a key for {guide.keyFor}</GetKeyButton>
                    </div>
                  )}
                </details>
              ))}
              <details name="agent-guide" className="px-4 py-3">
                <summary className="cursor-pointer font-medium">Something else</summary>
                <p className="mt-3 text-sm text-muted-foreground">
                  Any agent that takes an MCP server address works the same way: paste the address, then sign in. If yours
                  asks for a key or a header instead, get a key here.
                </p>
                {isOwner && (
                  <div className="mt-4 flex flex-wrap items-end gap-3">
                    <div className="min-w-0 flex-1 basis-56 space-y-1.5">
                      <Label htmlFor="other-agent">Which app is it for?</Label>
                      <Input id="other-agent" value={otherApp} maxLength={80} placeholder="Cursor" autoComplete="off" onChange={(event) => setOtherApp(event.target.value)} />
                    </div>
                    <GetKeyButton name={otherApp.trim() || "My AI app"} onKey={showNew}>Get a key</GetKeyButton>
                  </div>
                )}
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
          <CardContent><Connections changes={made} onKey={setShown} /></CardContent>
        </Card>
      </div>
      <KeyValues agentKey={shown} address={ADDRESS} onClose={() => setShown(null)} />
    </PremiumFeatureGate>
  );
}
