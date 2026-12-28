"use client";
import { Suspense, useEffect } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { notePage, watchVisibility } from "@/lib/usage/client";

function Watch() {
  const path = usePathname();
  const search = useSearchParams().toString();
  useEffect(() => { notePage(path, search); }, [path, search]);
  useEffect(watchVisibility, []);
  return null;
}

/** Notes which page is open. It draws nothing. See docs/USAGE_TRACKING.md. */
export function UsageTracker() {
  return <Suspense fallback={null}><Watch /></Suspense>;
}
