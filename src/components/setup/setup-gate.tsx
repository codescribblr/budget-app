"use client";
import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import type { SetupState } from "@/lib/setup/types";

/** Someone with nothing set up yet starts in setup. Runs only on the classic dashboard, never on a page someone chose. */
export function SetupGate() {
  const pathname = usePathname(), router = useRouter();
  useEffect(() => {
    if (pathname !== "/dashboard") return;
    let active = true;
    fetch("/api/setup", { cache: "no-store" }).then(async (response) => {
      if (!response.ok) return;
      const state = await response.json() as SetupState;
      if (active && state.empty && state.canEdit && state.status === null) router.replace("/new/setup");
    }).catch(() => { /* The dashboard still works; setup stays one click away. */ });
    return () => { active = false; };
  }, [pathname, router]);
  return null;
}
