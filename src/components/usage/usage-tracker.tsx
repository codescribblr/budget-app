"use client";
import { Suspense, useEffect } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { notePage, watchVisibility } from "@/lib/usage/client";
import { watchUse } from "@/lib/usage/watch";

function Watch() {
  const path = usePathname();
  const search = useSearchParams().toString();
  useEffect(() => { notePage(path, search); }, [path, search]);
  useEffect(watchVisibility, []);
  useEffect(watchUse, []);
  return null;
}

/** Notes how the app is used. It draws nothing. See docs/USAGE_TRACKING.md. */
export function UsageTracker() {
  return <Suspense fallback={null}><Watch /></Suspense>;
}
