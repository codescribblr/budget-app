"use client";
import { useEffect, useRef } from "react";
import { usePathname, useSearchParams } from "next/navigation";

/**
 * A link can open a form on its page, like `?action=new`. It waits until the page is ready, then the
 * address forgets it, so reloading or going back doesn't open the form again.
 */
export function useLinkedAction(ready: boolean, open: (action: string) => void) {
  const pathname = usePathname(), params = useSearchParams();
  const action = params.get("action");
  const latest = useRef(open);
  latest.current = open;
  useEffect(() => {
    if (!ready || !action) return;
    const rest = new URLSearchParams(params.toString());
    rest.delete("action");
    window.history.replaceState(null, "", `${pathname}${rest.size ? `?${rest}` : ""}`);
    latest.current(action);
  }, [ready, action, params, pathname]);
}
