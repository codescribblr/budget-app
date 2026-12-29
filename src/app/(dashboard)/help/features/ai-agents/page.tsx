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
          Ask ChatGPT, Claude, Gemini, Grok or another AI app about your budget, or have it make changes for you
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
                title: 'Choose its budgets and what it can do',
                content: 'The app sends you here to sign in. If you have more than one budget, tick the ones it can use. Then pick “Only read”, “Read, update balances and upload” or “Read and make changes”. Check the name and the site you will go back to before you allow it.',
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
            Balances, envelopes, transactions, income, bills, goals and net worth, in the budgets you choose and no others.
          </p>
          <p>
            An app that can use several budgets has to say which one it means every time, and each answer says which budget
            it came from. To change its budgets, choose Budgets next to it
            in <Link href="/settings/ai-agents" className={link}>AI Agents</Link>, then start a new chat so the app notices.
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
          <CardTitle className="text-xl">What it can change</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 text-sm text-muted-foreground">
          <p>
            Nothing, unless you let it. Next to the app in <Link href="/settings/ai-agents" className={link}>AI Agents</Link>,
            choose what it can do. You can change that any time. After you do, start a new chat so the app notices.
          </p>
          <p>
            With <strong className="text-foreground">Update balances and upload</strong>, it can update the balances of your
            accounts, cards, loans and other assets, and upload transactions. Uploads wait until you review them. This is a
            good fit for an agent that checks your banks for you.
          </p>
          <p>With <strong className="text-foreground">Make changes</strong>, it can:</p>
          <ul className="list-disc space-y-2 pl-5">
            <li>Move transactions to another envelope, split them, or fix their details</li>
            <li>Upload statements and lists of transactions, then put each one in an envelope</li>
            <li>Update the balances of accounts, cards, loans and other assets</li>
            <li>Create, rename, budget, archive and fund envelopes, and move money between them</li>
            <li>Change your income, and create or change goals</li>
          </ul>
          <p>It can&rsquo;t delete anything, and it can&rsquo;t move real money at your bank.</p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-xl">See what it changed</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 text-sm text-muted-foreground">
          <p>
            <Link href="/settings/ai-activity" className={link}>AI Activity</Link> in Settings lists every change: which app
            made it, when, who allowed that app, and each value before and after. Search it by envelope, merchant or
            account. Nobody can edit it, and it stays after you disconnect the app.
          </p>
          <p>To fix a mistake, open the change and put the old value back, or ask the agent to.</p>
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
            <li>Find purchases that are in the wrong envelope and move them.</li>
            <li>Here is my card statement. Upload it and put each purchase in an envelope.</li>
            <li>Fund this month&rsquo;s envelopes from what&rsquo;s available. Show me the amounts first.</li>
            <li>Which accounts haven&rsquo;t been checked against the bank lately?</li>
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
            <Link href="/settings/ai-agents" className={link}>AI Agents</Link>. It loses access to all its budgets right away.
          </p>
          <p>
            <strong className="text-foreground">It says it needs to sign in again.</strong> Connect it again from the AI
            app. This happens after about six months without use, or when every budget it could use is gone.
          </p>
          <p>
            <strong className="text-foreground">There&rsquo;s no way to sign in, or it asks for a key.</strong> In{' '}
            <Link href="/settings/ai-agents" className={link}>AI Agents</Link>, open the steps for your app and get a key. You
            see everything to copy into the app, once.
          </p>
          <p>
            <strong className="text-foreground">Its key expired.</strong> A key works for a year. Choose Get a new key next to
            the app in <Link href="/settings/ai-agents" className={link}>AI Agents</Link>, then put the new one in the app. It
            can do the same things as before.
          </p>
        </CardContent>
      </Card>

      <WasThisHelpful articlePath="/help/features/ai-agents" />
    </div>
  );
}
