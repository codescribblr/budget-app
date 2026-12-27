import { headers } from 'next/headers';
import { OAuthError } from '@modelcontextprotocol/server';
import { AccountLayout } from '@/components/marketing/account-layout';
import { AgentApproval, AgentProblem } from '@/components/marketing/agent-approval';
import { getUserAccounts } from '@/lib/account-context';
import { agentOrigin } from '@/lib/agents/config';
import { checkAuthorization, type AuthorizationParams } from '@/lib/agents/oauth';
import { APP_NAME } from '@/lib/branding';
import { isExternalApiAccessEnabled } from '@/lib/external-api/auth';

export const metadata = { title: `Connect an AI agent | ${APP_NAME}`, robots: { index: false } };

type Query = Record<string, string | string[] | undefined>;

/** An AI app sends its person here. Middleware has already made them sign in. */
export default async function AuthorizePage({ searchParams }: { searchParams: Promise<Query> }) {
  const params = Object.fromEntries(
    Object.entries(await searchParams).filter((entry): entry is [string, string] => typeof entry[1] === 'string')
  ) as AuthorizationParams;
  const host = process.env.NODE_ENV === 'development' ? (await headers()).get('host') : null;

  try {
    const { client, redirectUri } = await checkAuthorization(params, agentOrigin({ url: `http://${host ?? 'localhost'}` }));
    const owned = (await getUserAccounts()).filter((account) => account.isOwner);
    const budgets = await Promise.all(
      owned.map(async ({ accountId, accountName }) => ({
        id: accountId,
        name: accountName,
        available: await isExternalApiAccessEnabled(accountId),
      }))
    );
    budgets.sort((a, b) => Number(b.available) - Number(a.available) || a.name.localeCompare(b.name));
    return (
      <AccountLayout artwork="envelope">
        <AgentApproval appName={client.name} returnHost={new URL(redirectUri).hostname} params={params} budgets={budgets} />
      </AccountLayout>
    );
  } catch (error) {
    if (!(error instanceof OAuthError)) throw error;
    return (
      <AccountLayout artwork="envelope">
        <AgentProblem message={error.message} />
      </AccountLayout>
    );
  }
}
