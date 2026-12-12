import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { AccountLayout, AccountTitle } from "@/components/marketing/account-layout";
import styles from "@/components/marketing/account.module.css";
import { APP_NAME } from "@/lib/branding";

export const metadata = { title: `Page not found | ${APP_NAME}`, robots: { index: false } };

export default function NotFound() {
  return (
    <AccountLayout artwork="compass">
      <p className="mb-4 max-[760px]:text-center text-sm font-semibold tracking-widest text-primary">404</p>
      <AccountTitle accent="found.">Page not</AccountTitle>
      <p className={styles.lead}>We couldn’t find that page. Check the address or head back to Jarback.</p>
      <Link href="/" className={styles.action}>Back to Jarback <ArrowRight size={18} aria-hidden /></Link>
    </AccountLayout>
  );
}
