import type { ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { BrandLogo } from "@/components/brand-logo";
import { APP_NAME } from "@/lib/branding";
import { PublicLayout } from "./public-layout";
import styles from "./account.module.css";

type AccountLayoutProps = {
  children: ReactNode;
  artwork: "window" | "envelope" | "letter" | "compass";
  switchLink?: { href: string; hint: string; label: string };
};

export function AccountLayout({ artwork, switchLink, children }: AccountLayoutProps) {
  return (
    <PublicLayout>
      <div className={styles.account}>
        <header className={styles.top}>
          <div>
            <Link href="/" aria-label={`${APP_NAME} home`}><BrandLogo decorative className="h-[33px] sm:h-10" /></Link>
            {switchLink && <div>
              <span>{switchLink.hint}</span>
              <Link href={switchLink.href}>{switchLink.label}<ArrowRight size={17} aria-hidden /></Link>
            </div>}
          </div>
        </header>
        <main className={styles.stage}>
          <div className={styles.content}>{children}</div>
          {artwork === "compass"
            ? <div className={styles.compass} aria-hidden />
            : <Image className={styles.art} alt="" src={`/marketing/${artwork}.webp`} width={1152} height={1152}
                priority sizes="(max-width: 760px) 160px, (max-width: 1280px) 42vw, 525px" />}
        </main>
        <footer className={styles.foot}>
          <div>
            <span>© {new Date().getFullYear()} {APP_NAME}</span>
            <Link href="/privacy">Privacy policy</Link>
            <Link href="/terms">Terms of service</Link>
          </div>
        </footer>
      </div>
    </PublicLayout>
  );
}

export function AccountTitle({ children, accent }: { children: ReactNode; accent: string }) {
  return <h1>{children} <em>{accent}</em></h1>;
}

export function AccountSkeleton({ signup = false, invitation = false }: { signup?: boolean; invitation?: boolean }) {
  return (
    <div className={styles.skeleton} role="status">
      <span className="sr-only">{invitation ? "Checking invitations…" : "Loading form…"}</span>
      <i /><i /><i /><i />
      {!invitation && <i />}
      {signup && <i />}
      <i />
    </div>
  );
}
