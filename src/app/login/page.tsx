import { Suspense } from "react";
import { APP_NAME } from "@/lib/branding";
import { AccountLayout, AccountSkeleton } from "@/components/marketing/account-layout";
import { LoginForm } from "./login-form";

export const metadata = { title: `Log in | ${APP_NAME}` };

export default function LoginPage() {
  return (
    <Suspense fallback={<AccountLayout artwork="window"><AccountSkeleton /></AccountLayout>}>
      <LoginForm />
    </Suspense>
  );
}
