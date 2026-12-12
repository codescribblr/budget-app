import { AccountLayout } from "@/components/marketing/account-layout";
import { InvitationFlow } from "@/components/marketing/invitation-flow";
import { APP_NAME } from "@/lib/branding";

export const metadata = { title: `Choose a budget | ${APP_NAME}`, robots: { index: false } };

export default function ChooseAccountPage() {
  return (
    <AccountLayout artwork="letter">
      <InvitationFlow />
    </AccountLayout>
  );
}
