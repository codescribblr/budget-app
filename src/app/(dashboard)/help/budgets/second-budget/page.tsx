import Link from 'next/link';
import { Breadcrumbs } from '@/components/help/Breadcrumbs';
import { Callout } from '@/components/help/Callout';
import { WasThisHelpful } from '@/components/help/WasThisHelpful';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

const link = 'text-primary hover:underline';

export default function SecondBudgetHelpPage() {
  return (
    <div className="space-y-8">
      <Breadcrumbs
        items={[
          { label: 'Help Center', href: '/help' },
          { label: 'More Than One Budget', href: '/help/budgets/second-budget' },
          { label: 'Do I need a second budget?', href: '/help/budgets/second-budget' },
        ]}
      />

      <div>
        <h1 className="text-3xl font-bold mb-2">Do I need a second budget?</h1>
        <p className="text-lg text-muted-foreground">
          Only when some of your money shouldn&rsquo;t mix with the rest
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-xl">It helps when</CardTitle>
        </CardHeader>
        <CardContent>
          <ul className="list-disc space-y-2 pl-5 text-sm text-muted-foreground">
            <li>
              Money from a rental or a business counts in your Available to save, so you end up spending it at home.
            </li>
            <li>A rental, a business or a club has its own bank accounts and its own spending to keep track of.</li>
            <li>Somebody should see part of your money and not the rest, like an accountant who only needs the rentals.</li>
          </ul>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-xl">One budget is simpler when</CardTitle>
        </CardHeader>
        <CardContent>
          <ul className="list-disc space-y-2 pl-5 text-sm text-muted-foreground">
            <li>You&rsquo;re saving for something. Use an envelope or a <Link href="/help/features/goals" className={link}>goal</Link>.</li>
            <li>You want to see what one trip or one project costs. Use a tag.</li>
            <li>You share your money with a partner. Invite them to the budget you have.</li>
          </ul>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-xl">What stays apart, and what doesn&rsquo;t</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 text-sm text-muted-foreground">
          <p>
            <strong className="text-foreground">Each budget has its own</strong> accounts, cards, envelopes, transactions,
            goals, reports, bank connections and people. Its Available to save only counts its own money.
          </p>
          <p>
            <strong className="text-foreground">All of them share</strong> your login and one Premium subscription, which
            covers up to 5 budgets of your own. Your weekly email about subscriptions and bills has a section for each one.
          </p>
          <p>
            <strong className="text-foreground">Your net worth can add them up.</strong> In budgets that use the Retirement
            Planning tool, the Net worth page shows all your budgets together or one at a time. Under Budgets in Settings, you
            choose which ones count in your net worth and which ones count in your retirement forecast.
          </p>
          <Callout type="important" title="Keep each account in one budget">
            If you add the same bank account to two budgets, your net worth counts it twice. To put an account in another
            budget, <Link href="/help/budgets/move-accounts" className={link}>move it</Link>.
          </Callout>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-xl">Start one</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 text-sm text-muted-foreground">
          <p>
            Open <Link href="/new/settings/account" className={link}>Budgets</Link> in Settings and choose New budget. You
            can answer a few questions, start empty, or move accounts in from a budget you have. This is part of the new
            look, and more than one budget needs Premium.
          </p>
          <p>
            For rentals, follow <Link href="/help/budgets/rentals" className={link}>Set up a budget for rentals</Link>.
          </p>
        </CardContent>
      </Card>

      <WasThisHelpful articlePath="/help/budgets/second-budget" />
    </div>
  );
}
