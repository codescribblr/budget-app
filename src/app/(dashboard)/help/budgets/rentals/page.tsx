import Link from 'next/link';
import { Breadcrumbs } from '@/components/help/Breadcrumbs';
import { Callout } from '@/components/help/Callout';
import { StepList } from '@/components/help/StepList';
import { WasThisHelpful } from '@/components/help/WasThisHelpful';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

const link = 'text-primary hover:underline';

export default function RentalsBudgetHelpPage() {
  return (
    <div className="space-y-8">
      <Breadcrumbs
        items={[
          { label: 'Help Center', href: '/help' },
          { label: 'More Than One Budget', href: '/help/budgets/second-budget' },
          { label: 'Set up a budget for rentals', href: '/help/budgets/rentals' },
        ]}
      />

      <div>
        <h1 className="text-3xl font-bold mb-2">Set up a budget for rentals</h1>
        <p className="text-lg text-muted-foreground">
          Keep rent and repairs out of the money you live on, and still see it all in your net worth
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-xl">Set it up</CardTitle>
        </CardHeader>
        <CardContent>
          <StepList
            steps={[
              {
                title: 'Make one budget for all your rentals',
                content: (
                  <>
                    Open <Link href="/new/settings/account" className={link}>Budgets</Link> in Settings, choose New budget and
                    name it Rentals. One is enough for several properties, unless two of them keep their money completely
                    separate. If the rentals are in your budget today, pick Move accounts in.
                  </>
                ),
              },
              {
                title: 'Move what belongs to the rentals',
                content: (
                  <>
                    Take the rental checking, savings and cards, each property and its mortgage, and the envelopes you use for
                    them. Their history comes along. <Link href="/help/budgets/move-accounts" className={link}>Move accounts</Link>{' '}
                    explains each step.
                  </>
                ),
              },
              {
                title: 'Give each property its own envelopes',
                content: 'Repairs, taxes, insurance and utilities are a good start. Add a tag for each property, so you can look at one property at a time.',
              },
              {
                title: 'Connect the rental bank accounts again',
                content: 'Bank connections can’t move between budgets. The page you see after the move lists the ones to connect in Rentals.',
              },
              {
                title: 'Let your AI app use it too',
                content: (
                  <>
                    If you use one, open <Link href="/new/settings/ai-agents" className={link}>AI Agents</Link> in Settings,
                    choose Budgets next to the app and tick Rentals.
                  </>
                ),
              },
              {
                title: 'Check your net worth',
                content: 'The total for all your budgets should be the same as before you started.',
              },
            ]}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-xl">Pay yourself</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 text-sm text-muted-foreground">
          <p>
            Decide what the rentals pay you each month. When you send that money to your personal checking, it shows up in
            both budgets:
          </p>
          <ul className="list-disc space-y-2 pl-5">
            <li>In Rentals, it&rsquo;s spending. Put it in an envelope such as Paid to me.</li>
            <li>In your personal budget, it&rsquo;s income.</li>
          </ul>
          <p>Your personal budget then only has the money you chose to pay yourself. The rest stays with the rentals.</p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-xl">Things that come up</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 text-sm text-muted-foreground">
          <p>
            <strong className="text-foreground">You paid for a repair with your own card.</strong> Record it in your personal
            budget, in an envelope such as Owed by Rentals. Then pay yourself back from Rentals, and put that money in the same
            envelope.
          </p>
          <p>
            <strong className="text-foreground">One receipt has things for both.</strong> Record the whole purchase in the
            budget whose card paid, then pay back the difference.
          </p>
          <p>
            <strong className="text-foreground">You hold a tenant&rsquo;s deposit.</strong> Keep it in its own envelope, so
            you don&rsquo;t spend it. It still counts in your net worth. If you don&rsquo;t want that, add a loan for what you
            owe the tenant.
          </p>
          <Callout type="tip" title="Your accountant only needs the rentals?">
            Open Rentals and invite them there. They can&rsquo;t see that you have another budget.
          </Callout>
        </CardContent>
      </Card>

      <WasThisHelpful articlePath="/help/budgets/rentals" />
    </div>
  );
}
