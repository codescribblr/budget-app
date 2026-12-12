import { Suspense } from "react";
import { APP_NAME } from "@/lib/branding";
import { AccountLayout, AccountSkeleton } from "@/components/marketing/account-layout";
import { SignupForm } from "./signup-form";

export const metadata = { title: `Create an account | ${APP_NAME}` };

export default function SignupPage() {
  return (
    <Suspense fallback={<AccountLayout artwork="envelope"><AccountSkeleton signup /></AccountLayout>}>
      <SignupForm />
    </Suspense>
  );
}
