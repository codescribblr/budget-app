"use client";

import { useEffect, useState } from "react";
import { accountUpdateTime } from "@/lib/account-update-time";

// One clock for the whole list, independent of budget refreshes and edits.
export function useAccountClock() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const timer = window.setInterval(tick, 60_000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, []);
  return now;
}

const exactTime = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "short",
});

export function AccountUpdateTime({
  updatedAt,
  now,
}: {
  updatedAt: string;
  now: number;
}) {
  const stamp = Date.parse(updatedAt);
  const label = accountUpdateTime(stamp, now);
  if (!label) return null;
  return (
    <time
      className="nl-account-time"
      dateTime={updatedAt}
      title={`Last updated ${exactTime.format(stamp)}`}
    >
      <span className="sr-only">Last updated </span>
      {label}
    </time>
  );
}
