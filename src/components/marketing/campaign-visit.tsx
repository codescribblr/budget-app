"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { campaignTags, CAMPAIGN_PAGES, VISIT_COOKIE, VISIT_ID } from "@/lib/growth/campaigns";

function cookie() {
  return document.cookie.split("; ").find(value => value.startsWith(VISIT_COOKIE + "="))?.split("=")[1];
}

function send(payload: object) {
  void fetch("/api/growth/visit", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
    keepalive: true, referrerPolicy: "origin",
  }).catch(() => {});
}

// Also carry the first page on a fast in-app navigation if its initial request is still in flight.
let first: { id: string; landing: string } & ReturnType<typeof campaignTags> | undefined;

export function recordVisit(confirmed = false) {
  try {
    if (process.env.NEXT_PUBLIC_DEPLOYMENT_MODE === "staging") return;
    const landing = window.location.pathname;
    if (!CAMPAIGN_PAGES.some(page => page === landing)) return;
    let id = cookie();
    if (confirmed) {
      if (id && VISIT_ID.test(id)) send({ event: "confirmed" });
      return;
    }
    const signup = landing === "/signup";
    if (!id || !VISIT_ID.test(id)) {
      id = crypto.randomUUID();
      const secure = window.location.protocol === "https:" ? "; Secure" : "";
      document.cookie = VISIT_COOKIE + "=" + id + "; Path=/; Max-Age=1800; SameSite=Lax" + secure;
      if (cookie() !== id) return;
      first = { id, landing, ...campaignTags(new URLSearchParams(window.location.search)) };
    } else if (!signup) {
      return;
    }
    const touch = first?.id === id ? first : { landing, ...campaignTags(new URLSearchParams(window.location.search)) };
    send({ event: signup ? "signup" : "visit", landing: touch.landing,
      source: touch.source, medium: touch.medium, campaign: touch.campaign });
  } catch {
    // Cookies and analytics are optional, including during signup.
  }
}

export function CampaignVisit() {
  const path = usePathname();
  useEffect(() => { recordVisit(); }, [path]);
  return null;
}
