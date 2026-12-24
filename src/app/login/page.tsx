import { Suspense } from "react";
import { APP_NAME } from "@/lib/branding";
import { searchPage } from "@/lib/public-metadata";
import { AccountLayout, AccountSkeleton } from "@/components/marketing/account-layout";
import { LoginForm } from "./login-form";

export const metadata = searchPage("/login", {
  title: `Log in | ${APP_NAME}`,
  description: `Log in to ${APP_NAME} to check your envelopes, review new transactions and plan your next paycheck.`,
});

export default function LoginPage() {
  return (
    <Suspense fallback={<AccountLayout artwork="window"><AccountSkeleton /></AccountLayout>}>
      <LoginForm />
    </Suspense>
  );
}
