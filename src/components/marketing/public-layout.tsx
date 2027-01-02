import type { ReactNode } from "react";
import Link from "next/link";
import { Fraunces } from "next/font/google";
import { BrandLogo } from "@/components/brand-logo";
import { APP_NAME } from "@/lib/branding";
import "@/components/new-look/shared-theme.css";
import { comparisons } from "./comparisons";
import { CampaignVisit } from "./campaign-visit";
import styles from "./home.module.css";

const accent = Fraunces({
  subsets: ["latin"],
  weight: "500",
  style: "italic",
  variable: "--font-accent",
});

export const publicTheme = `new-look-theme ${accent.variable} ${styles.home}`;

export function PublicLayout({ children }: { children: ReactNode }) {
  return (
    <div id="top" className={publicTheme}>
      <CampaignVisit />
      {children}
    </div>
  );
}

export function Footer() {
  return (
    <footer className={styles.footer}>
      <div className={styles.container}>
        <div>
          <a href="/#top" aria-label={`${APP_NAME} home`}><BrandLogo decorative className="h-9" /></a>
          <p>© {new Date().getFullYear()} {APP_NAME}</p>
        </div>
        <nav aria-label="Product">
          <h2>Product</h2>
          <Link href="/features">Features</Link>
          <a href="/#difference">How it works</a>
          <a href="/#pricing">Pricing</a>
          <a href="/#faq">FAQ</a>
        </nav>
        <nav aria-label="Learn">
          <h2>Learn</h2>
          <Link href="/envelope-budgeting">Envelope budgeting</Link>
          {comparisons.map(({ competitor, href }) => (
            <Link href={href} key={href}>{APP_NAME} vs. {competitor}</Link>
          ))}
        </nav>
        <nav aria-label="Developers" id="developers">
          <h2>Developers</h2>
          <a href="/api/v1/docs">API reference</a>
          <a href="/api/v1/openapi.json">OpenAPI spec</a>
          <a href="/api/v1/docs-reporting">Reporting API</a>
          <a href="/api/v1/openapi-reporting.json">Reporting spec</a>
        </nav>
        <nav aria-label="Login and legal">
          <h2>Login &amp; legal</h2>
          <Link href="/login">Log in</Link>
          <Link href="/signup">Sign up</Link>
          <Link href="/privacy">Privacy policy</Link>
          <Link href="/terms">Terms of service</Link>
        </nav>
      </div>
    </footer>
  );
}
