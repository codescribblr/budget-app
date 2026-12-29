import Link from "next/link";
import { BrandLogo } from "@/components/brand-logo";
import { publicTheme } from "@/components/marketing/public-layout";
import { APP_NAME } from "@/lib/branding";
import { SetupBudget } from "./setup-budget";
import styles from "./setup.module.css";

/** Page frame shared by every setup step and its loading state, so nothing moves when answers arrive. */
export function SetupShell({ children, progress, leave, solo, innerRef }: { children: React.ReactNode; progress?: { label: string; percent: number; count: string } | null; leave?: { href: string; label: string | null } | null; solo?: boolean; innerRef?: React.Ref<HTMLDivElement> }) {
  return (
    <div className={`${publicTheme} ${styles.setup}`} ref={innerRef}>
      <header className={styles.top}><div>
        <div className={styles.which}><BrandLogo className="h-[33px] sm:h-9" /><SetupBudget /></div>
        {progress ? <div className={styles.progress} role="group" aria-label="Setup progress"><div><strong>{progress.label}</strong><span>{progress.count}</span></div><div className={styles.bar} role="progressbar" aria-label="Setup progress" aria-valuenow={progress.percent} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${progress.percent}%` }} /></div></div> : <span />}
        {leave?.label ? <Link className={styles.leave} href={leave.href}>{leave.label}</Link> : <span />}
      </div></header>
      <main className={styles.body} data-solo={solo || undefined} data-hide-preview aria-label={`Set up ${APP_NAME}`}>{children}</main>
    </div>
  );
}

/** The shape of a setup step while the saved answers load. Nothing here looks like a control. */
export function SetupBones() {
  return (
    <div className={`${styles.step} ${styles.bones}`} role="status" aria-busy="true">
      <span className="sr-only">Loading your setup…</span>
      <i style={{ height: 50, width: "72%" }} /><i style={{ height: 21, width: "88%" }} /><i style={{ height: 94 }} /><i style={{ height: 94 }} /><i style={{ height: 94 }} />
    </div>
  );
}
