import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { AccountLayout, AccountTitle } from "@/components/marketing/account-layout";
import styles from "@/components/marketing/account.module.css";
import { APP_NAME } from "@/lib/branding";

export const metadata = { title: `Login failed | ${APP_NAME}`, robots: { index: false } };

export default function AuthCodeError() {
  return (
    <AccountLayout artwork="letter">
      <AccountTitle accent="again.">Let’s try</AccountTitle>
      <p className={styles.lead}>We couldn’t finish logging you in. If you used an email link, try the newest one in your inbox or request a fresh link from the login page.</p>
      <Link href="/login" className={styles.action}>Back to login <ArrowRight size={18} aria-hidden /></Link>
    </AccountLayout>
  );
}
