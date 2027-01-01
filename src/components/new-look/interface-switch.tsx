"use client";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Sparkles, ArrowLeftRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { interfaceRoute, INTERFACE_COOKIE, isNotificationPath } from "@/lib/new-look";

/** The look that opens next time on this device. */
export function rememberInterface(target: "new" | "classic") {
  document.cookie = `${INTERFACE_COOKIE}=${target}; Path=/; Max-Age=31536000; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`;
}

export function useSwitchDestination(target: "new" | "classic") {
  const pathname = usePathname();
  const params = useSearchParams();
  const inbox = isNotificationPath(pathname.replace(/^\/new\//, "/"));
  return interfaceRoute(inbox && params.size ? pathname + "?" + params : pathname, target);
}

export function InterfaceSwitch({ target }: { target: "new" | "classic" }) {
  const href = useSwitchDestination(target);
  const Icon = target === "new" ? Sparkles : ArrowLeftRight;
  return (
    <Button variant="outline" size="sm" asChild>
      <Link
        href={href}
        prefetch={isNotificationPath(href) ? false : undefined}
        onClick={(event) => {
          if (!event.defaultPrevented) rememberInterface(target);
        }}
      >
        <Icon className="size-4" />
        <span className="hidden sm:inline">{target === "new" ? "Try the new look" : "Switch to classic"}</span>
        <span className="sm:hidden">{target === "new" ? "New look" : "Classic"}</span>
      </Link>
    </Button>
  );
}
