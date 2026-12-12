import { AccountLayout } from "@/components/marketing/account-layout";
import { InvitationFlow } from "@/components/marketing/invitation-flow";
import { APP_NAME } from "@/lib/branding";

export const metadata = { title: `Budget invitation | ${APP_NAME}`, robots: { index: false } };

export default async function AcceptInvitationPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return (
    <AccountLayout artwork="letter">
      <InvitationFlow key={token} token={token} />
    </AccountLayout>
  );
}
