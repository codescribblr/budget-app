import { Suspense } from "react";
import { APP_NAME } from "@/lib/branding";
import { searchPage } from "@/lib/public-metadata";
import { AccountLayout, AccountSkeleton } from "@/components/marketing/account-layout";
import { SignupForm } from "./signup-form";

export const metadata = searchPage("/signup", {
  title: `Create a free account | ${APP_NAME}`,
  description: `Start budgeting with digital envelopes for free. Create a ${APP_NAME} account without a trial or credit card, and invite your partner to share the budget.`,
});

export default function SignupPage() {
  return (
    <Suspense fallback={<AccountLayout artwork="envelope"><AccountSkeleton signup /></AccountLayout>}>
      <SignupForm />
    </Suspense>
  );
}
