import Link from "next/link";
import { Breadcrumbs } from "@/components/help/Breadcrumbs";
import { Callout } from "@/components/help/Callout";
import { StepList } from "@/components/help/StepList";
import { WasThisHelpful } from "@/components/help/WasThisHelpful";
import { Card, CardContent, CardHeader } from "@/components/ui/card";

const articlePath = "/help/features/envelopes";

export default function EnvelopesHelpPage() {
  return (
    <div className="space-y-6">
      <Breadcrumbs
        items={[
          { label: "Help Center", href: "/help" },
          { label: "Envelopes", href: articlePath },
        ]}
      />
      <header className="space-y-3">
        <h1 className="text-3xl font-bold">Envelopes and your monthly plan</h1>
        <p>
          Monthly Plan is now part of{" "}
          <Link className="underline" href="/new/budget">
            Envelopes
          </Link>{" "}
          in the new look. Your{" "}
          <strong>Monthly budget</strong> is what you plan to set aside.{" "}
          <strong>Available</strong> is what’s in the envelope today, including
          money carried over from earlier months.
        </p>
        <p className="text-sm text-muted-foreground">
          You need edit access to change amounts or move money.
        </p>
        <nav
          aria-label="In this guide"
          className="flex flex-wrap gap-x-5 gap-y-2 text-sm font-medium text-primary underline underline-offset-4"
        >
          <a href="#monthly-budget">Edit your plan</a>
          <a href="#suggestions">Check a suggestion</a>
          <a href="#cover">Cover a shortfall</a>
        </nav>
      </header>

      <Card id="monthly-budget" className="scroll-mt-24">
        <CardHeader>
          <h2 className="text-xl font-semibold">Edit your monthly budget</h2>
        </CardHeader>
        <CardContent>
          <StepList
            steps={[
              {
                title: "Try a monthly amount",
                content: (
                  <>
                    Type an amount in the list. The total updates as you type,
                    even when the list is filtered. As you scroll, a smaller
                    summary keeps your budget, projected income and the
                    difference in view. Check{" "}
                    <Link href="/new/income" className="underline">
                      Income
                    </Link>{" "}
                    if your projected take-home pay looks off.
                  </>
                ),
              },
              {
                title: "Check the envelope",
                content: (
                  <>
                    Select its name. Open <strong>Overview</strong> for spending
                    history, <strong>Activity</strong> for purchases and
                    credits, or <strong>Details</strong> for the name, purpose,
                    targets and notes. Some options depend on your settings. On
                    a phone, tap <strong>Done</strong> to return to the list.
                    Your draft stays on this page as you switch envelopes.
                  </>
                ),
              },
              {
                title: "Add an envelope if you need one",
                content: (
                  <>
                    Choose <strong>New envelope</strong> (<strong>New</strong>{" "}
                    on a small screen), enter its name and amount, then choose{" "}
                    <strong>Add to draft</strong>. For a yearly cost, enter
                    either the yearly target or its monthly share. For example,
                    $600 a year works out to $50 a month.
                  </>
                ),
              },
              {
                title: "Review before you leave",
                content: (
                  <>
                    Choose <strong>Review changes</strong>. Check the old and
                    new amounts, undo individual edits if needed, then choose{" "}
                    <strong>Save changes</strong>. Saving sets future funding
                    targets. Your balances stay the same until you{" "}
                    <Link className="underline" href="/new/payday">
                      fund your envelopes
                    </Link>{" "}
                    or change them separately. If only some edits save, review
                    the remaining ones and try again.
                  </>
                ),
              },
            ]}
          />
          <p className="text-sm">
            For example, $3,000 in projected income and a $2,900 monthly budget
            leave $100 <strong>Left to budget</strong>. A $3,050 budget puts you
            $50 <strong>Over income</strong>. Available to save shows how much of today’s money is still unassigned.
          </p>
        </CardContent>
      </Card>

      <Card id="suggestions" className="scroll-mt-24">
        <CardHeader>
          <h2 className="text-xl font-semibold">
            Should I raise or lower an amount?
          </h2>
        </CardHeader>
        <CardContent className="space-y-4">
          <p>
            Start with the <strong>Suggested changes</strong> filter (
            <strong>Suggestions</strong> on a smaller screen) to see envelopes
            with a proposed increase or decrease.
          </p>
          <p>
            In <strong>Overview</strong>, choose <strong>3M</strong>,{" "}
            <strong>6M</strong> or <strong>1Y</strong> to compare complete
            months of spending with your current draft. Choose a month in the
            chart or table to see its transactions. If there were refunds, try{" "}
            <strong>Subtract credits</strong> to see how they change the
            comparison.
          </p>
          <p>
            For everyday spending, Jarback looks for at least three complete
            months and a pattern above or below your budget in more than half of
            them. <strong>Hold</strong> means the average is close to your plan
            or the pattern is mixed. A dash means there’s no suggestion. Check
            for missing purchases or a one-time expense before changing your
            plan.
          </p>
          <Callout type="tip" title="The arrow shows the change">
            If Groceries is $300 and Jarback suggests an increase of $40, choose{" "}
            <strong>Use $340</strong> to try that monthly amount. You can still
            edit it before saving.
          </Callout>
          <p>
            Yearly costs need a full year of history, even with a shorter chart
            selected. A reserve shows progress toward its target. Manage goal
            contributions in{" "}
            <Link className="underline" href="/new/goals">
              Goals &amp; buffer
            </Link>
            .
          </p>
        </CardContent>
      </Card>

      <Card id="cover" className="scroll-mt-24">
        <CardHeader>
          <h2 className="text-xl font-semibold">Cover a negative balance</h2>
        </CardHeader>
        <CardContent className="space-y-4">
          <p>
            Open{" "}
            <Link className="underline" href="/new/budget?filter=negative">
              overdrawn envelopes
            </Link>{" "}
            and choose <strong>Cover</strong> below a negative Available amount.
          </p>
          <ul className="list-disc space-y-3 pl-5">
            <li>
              <strong>Adjust</strong> opens first. Enter the balance you want
              the envelope to have. Leave it at $0 to cover the exact shortfall.
              Check <strong>Available to save after</strong>, then choose{" "}
              <strong>Apply adjustment</strong>.
            </li>
            <li>
              <strong>Move</strong> lets you cover it from another envelope.
              Check both balances and choose <strong>Move money</strong>.
              Available to save stays the same.
            </li>
            <li>
              <strong>Activity</strong> shows what changed the balance,
              including funding, purchases, moves and adjustments.
            </li>
          </ul>
          <Callout
            type="warning"
            title="Balance changes take effect when you confirm"
          >
            Setting a −$30 balance to $0 takes $30 from Available to save.
            Jarback warns you if that takes Available to save below zero and
            lets you continue. Confirmed adjustments and moves leave your
            monthly budget unchanged. Discarding a draft won’t undo them.
          </Callout>
        </CardContent>
      </Card>

      <p className="text-sm text-muted-foreground">
        Using Classic? See{" "}
        <Link className="underline" href="/help/features/categories">
          Budget Categories
        </Link>{" "}
        and{" "}
        <Link className="underline" href="/help/features/money-movement">
          Money Movement
        </Link>
        .
      </p>
      <WasThisHelpful articlePath={articlePath} />
    </div>
  );
}
