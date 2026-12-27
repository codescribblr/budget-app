import Link from 'next/link';
import { Breadcrumbs } from '@/components/help/Breadcrumbs';
import { Callout } from '@/components/help/Callout';
import { StepList } from '@/components/help/StepList';
import { WasThisHelpful } from '@/components/help/WasThisHelpful';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

const link = 'text-primary hover:underline';

export default function AiAgentsHelpPage() {
  return (
    <div className="space-y-8">
      <Breadcrumbs
        items={[
          { label: 'Help Center', href: '/help' },
          { label: 'Features', href: '/help/features/dashboard' },
          { label: 'AI Agents', href: '/help/features/ai-agents' },
        ]}
      />

      <div>
        <h1 className="text-3xl font-bold mb-2">AI Agents</h1>
        <p className="text-lg text-muted-foreground">
          Ask ChatGPT, Claude, Gemini, Grok or another AI app about your budget and get answers from your live numbers
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-xl">Connect one</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">
            You need Premium, and you must be the budget&rsquo;s owner.
          </p>
          <StepList
            steps={[
              {
                title: 'Copy your address',
                content: (
                  <>
                    Open <Link href="/settings/ai-agents" className={link}>AI Agents</Link> in Settings and copy the
                    address. The steps for each app are there too.
                  </>
                ),
              },
              {
                title: 'Paste it into your AI app',
                content: 'Look for connectors or custom apps in its settings.',
              },
              {
                title: 'Choose a budget and allow it',
                content: 'The app sends you here to sign in. Check the name and the site you will go back to before you allow it.',
              },
            ]}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-xl">What it can see</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 text-sm text-muted-foreground">
          <p>
            Balances, envelopes, transactions, bills, goals and net worth for the one budget you choose. It can&rsquo;t
            change your budget or move money.
          </p>
          <p>
            Answers come from what is in your budget at that moment. If your last import was a week ago, the agent
            can&rsquo;t see this week&rsquo;s spending yet.
          </p>
          <Callout type="warning" title="What it reads leaves this app">
            The company that runs the agent receives what it looks up and handles it under its own privacy policy.
          </Callout>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-xl">Things to ask</CardTitle>
        </CardHeader>
        <CardContent>
          <ul className="list-disc space-y-2 pl-5 text-sm text-muted-foreground">
            <li>How much did we spend eating out last month, and how does that compare with the month before?</li>
            <li>Which subscriptions cost us the most in a year?</li>
            <li>Which envelopes are running low, and what did we spend from them?</li>
            <li>Are we on track for our goals?</li>
          </ul>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-xl">If something goes wrong</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 text-sm text-muted-foreground">
          <p>
            <strong className="text-foreground">Stop an agent.</strong> Choose Disconnect in{' '}
            <Link href="/settings/ai-agents" className={link}>AI Agents</Link>. It stops reading your budget right away.
          </p>
          <p>
            <strong className="text-foreground">It says it needs to sign in again.</strong> Connect it again from the AI
            app. This happens after about six months without use, or if the budget changes owner.
          </p>
          <p>
            <strong className="text-foreground">It asks for a key.</strong> Create a read-only one in{' '}
            <Link href="/settings/api-keys" className={link}>API Keys</Link> and use it as a bearer token.
          </p>
        </CardContent>
      </Card>

      <WasThisHelpful articlePath="/help/features/ai-agents" />
    </div>
  );
}
