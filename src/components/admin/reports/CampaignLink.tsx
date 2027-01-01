"use client";

import { useId, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import { NativeSelect } from "@/components/new-look/native-select";
import { APP_URL } from "@/lib/branding";
import { CAMPAIGN_MEDIA, CAMPAIGN_NAMES, CAMPAIGN_PAGES, CAMPAIGN_SOURCES, isCampaignName } from "@/lib/growth/campaigns";
import "./campaign-link.css";

const pages: Record<typeof CAMPAIGN_PAGES[number], string> = {
  "/": "Home",
  "/signup": "Sign up",
  "/features": "Features",
  "/envelope-budgeting": "Envelope budgeting",
  "/jarback-vs-everydollar": "Jarback vs. EveryDollar",
  "/jarback-vs-goodbudget": "Jarback vs. Goodbudget",
  "/jarback-vs-rocket-money": "Jarback vs. Rocket Money",
  "/jarback-vs-ynab": "Jarback vs. YNAB",
};
const fields = [
  { key: "page", label: "Landing page", options: CAMPAIGN_PAGES },
  { key: "source", label: "Source", options: CAMPAIGN_SOURCES },
  { key: "medium", label: "Medium", options: CAMPAIGN_MEDIA },
  { key: "campaign", label: "Campaign", options: CAMPAIGN_NAMES },
] as const;
const initial = { page: "/", source: "newsletter", medium: "email", campaign: "launch", number: "" };

export function campaignUrl(values: typeof initial) {
  if (fields.some(({ key, options }) => !options.some(code => values[key] === code))) return "";
  const name = values.campaign + (values.number ? "-" + values.number : "");
  if (!isCampaignName(name)) return "";
  const url = new URL(values.page, APP_URL);
  url.searchParams.set("utm_source", values.source);
  url.searchParams.set("utm_medium", values.medium);
  url.searchParams.set("utm_campaign", name);
  return url.href;
}

export async function copyCampaignLink(url: string, preview: Pick<HTMLTextAreaElement, "value" | "focus" | "select">) {
  try {
    await navigator.clipboard.writeText(url);
    return "copied";
  } catch {
    if (preview.value === url) {
      preview.focus();
      preview.select();
    }
    return "manual";
  }
}

export function CampaignLink() {
  const [values, setValues] = useState(initial);
  const [copying, setCopying] = useState(false);
  const [result, setResult] = useState<{ url: string; state: "copied" | "manual" }>();
  const busy = useRef(false);
  const preview = useRef<HTMLTextAreaElement>(null);
  const hint = useId();
  const url = campaignUrl(values);
  const copied = result?.url === url && result.state === "copied";

  function change(key: keyof typeof initial, value: string) {
    setResult(undefined);
    setValues(previous => ({ ...previous, [key]: value }));
  }

  async function copy() {
    if (!url || !preview.current || busy.current) return;
    busy.current = true;
    setCopying(true);
    setResult(undefined);
    try {
      const state = await copyCampaignLink(url, preview.current);
      if (preview.current?.value === url) setResult({ url, state });
    } finally {
      busy.current = false;
      setCopying(false);
    }
  }

  return (
    <section className="nl-panel ar-panel ar-link-builder">
      <h2>Build a campaign link</h2>
      <p className="nl-muted">Choose where people will land and how you’ll share the link. Use a different number for each version you want to compare.</p>
      <div className="ar-link-fields">
        {fields.map(({ key, label, options }) => (
          <label key={key}>
            {label}
            <NativeSelect value={values[key]} onChange={event => change(key, event.target.value)}>
              {options.map(code => <option key={code} value={code}>
                {key === "page" ? pages[code as keyof typeof pages] : code}
              </option>)}
            </NativeSelect>
          </label>
        ))}
        <label>
          Number (optional)
          <input type="text" inputMode="numeric" pattern="[0-9]{1,4}" placeholder="1–4 digits"
            aria-invalid={!url} aria-describedby={!url ? hint : undefined}
            value={values.number} onChange={event => change("number", event.target.value)} />
        </label>
      </div>
      {!url && <div id={hint} className="nl-negative" role="alert">Enter up to four digits or leave the number blank.</div>}
      <div className="ar-link-preview">
        <textarea ref={preview} aria-label="Campaign link" value={url} readOnly rows={2} spellCheck={false}
          onFocus={event => event.currentTarget.select()} />
        <button className="ar-button" type="button" disabled={!url || copying} aria-busy={copying} onClick={copy}>
          {copied ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />}
          {copying ? "Copying…" : "Copy link"}
        </button>
      </div>
      <div role="status" className={copying ? "sr-only" : "nl-muted"}>
        {copying ? "Copying the link…" : copied ? "Link copied." : result?.url === url && result.state === "manual"
          ? "Use your device’s Copy command to copy the selected link." : null}
      </div>
    </section>
  );
}
