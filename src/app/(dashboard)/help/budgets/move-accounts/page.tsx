import Link from 'next/link';
import { Breadcrumbs } from '@/components/help/Breadcrumbs';
import { Callout } from '@/components/help/Callout';
import { StepList } from '@/components/help/StepList';
import { WasThisHelpful } from '@/components/help/WasThisHelpful';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

const link = 'text-primary hover:underline';

export default function MoveAccountsHelpPage() {
  return (
    <div className="space-y-8">
      <Breadcrumbs
        items={[
          { label: 'Help Center', href: '/help' },
          { label: 'More Than One Budget', href: '/help/budgets/second-budget' },
          { label: 'Move accounts', href: '/help/budgets/move-accounts' },
        ]}
      />

      <div>
        <h1 className="text-3xl font-bold mb-2">Move accounts</h1>
        <p className="text-lg text-muted-foreground">
          Take an account to another budget with its transactions, envelopes and history
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-xl">Move them</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">You must own both budgets.</p>
          <StepList
            steps={[
              {
                title: 'Pick what moves',
                content: (
                  <>
                    Open <Link href="/new/settings/account" className={link}>Budgets</Link> in Settings and choose Pick accounts.
                    When you tick an account, the envelopes you mostly use with it are ticked too. When you tick a property, so
                    are its loan and income. Untick anything that should stay.
                  </>
                ),
              },
              {
                title: 'Check what changes',
                content: 'You see both budgets before and after. If something is tied to both, such as an envelope with purchases on each side, you choose where it goes. Nothing has moved yet.',
              },
              {
                title: 'Move',
                content: 'We back up both budgets first. Either everything you picked moves, or nothing does.',
              },
              {
                title: 'Do what’s left',
                content: 'The last page lists it, such as connecting a bank again. Look over both budgets before you start on it, while you can still undo.',
              },
            ]}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-xl">What to expect afterward</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 text-sm text-muted-foreground">
          <ul className="list-disc space-y-2 pl-5">
            <li>
              Transactions follow their account or card. Reports for past months in the old budget only show what stayed.
            </li>
            <li>
              The net worth of the old budget goes down that day, and the other one goes up by the same amount. The total for
              both stays the same.
            </li>
            <li>
              Some old transactions may use an envelope that&rsquo;s in the other budget now. They get an archived envelope
              with the same name and no money in it, so your history still makes sense.
            </li>
          </ul>
          <Callout type="warning" title="Bank connections can’t move">
            The bank stops updating the accounts that moved until you connect it again in their new budget. It may send the
            last few months a second time. Transactions you already have are marked as possible duplicates, so you can skip them.
          </Callout>
          <p>
            API keys and AI apps that can only use the old budget won&rsquo;t see what moved. You can add the other budget to
            an AI app in <Link href="/new/settings/ai-agents" className={link}>AI Agents</Link>. An API key opens one budget, so
            make another key.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-xl">Undo a move</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 text-sm text-muted-foreground">
          <p>
            Open the move under <Link href="/new/settings/account" className={link}>Budgets</Link> in Settings and choose Undo.
            Everything goes back where it was.
          </p>
          <p>
            You can&rsquo;t undo it once something that moved has changed, such as an account that got a new transaction. The
            page says what changed. You can still move the same things back the way you moved them here.
          </p>
          <p>
            To get a budget back exactly as it was, move everything back first. Then open that budget, go to{' '}
            <Link href="/new/settings/backup" className={link}>Backup &amp; Restore</Link> in Settings, and restore the backup we
            made right before the move. Anything you added or changed since is gone after that.
          </p>
        </CardContent>
      </Card>

      <WasThisHelpful articlePath="/help/budgets/move-accounts" />
    </div>
  );
}
