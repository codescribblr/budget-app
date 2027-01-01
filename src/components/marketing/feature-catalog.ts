type Feature = [name: string, detail: string, plan: "both" | "premium"];
type Group = { id: string; title: string; features: Feature[] };

export const catalog: Group[] = [
  {
    id: "planning",
    title: "Paychecks & envelopes",
    features: [
      ["Monthly plan", "Combine income from different jobs and pay schedules. In the new look, compare projected take-home pay with your monthly budget as you edit it in Envelopes.", "both"],
      ["Digital envelopes", "See what’s available in each envelope. In the new look, review up to a year of spending and try suggested budget changes without losing your edits.", "both"],
      ["Payday funding", "Divide a paycheck between envelopes and see how much each still needs this month. You can fund part now and the rest next payday.", "both"],
      ["Moving money", "Move $20 from dining out to groceries. Both envelope balances change. Your monthly budgets and bank balances stay the same.", "both"],
      ["Envelope types", "Choose a monthly expense, build up money for an annual bill or keep a reserve at a target balance.", "premium"],
      ["Priorities & Smart Allocation", "Rank rent ahead of the vacation fund. When a paycheck won’t cover everything, review a suggested split and adjust it before applying.", "premium"],
      ["Income buffer", "Put some of a larger payment aside and release it into your budget in a slower month.", "premium"],
    ],
  },
  {
    id: "spending",
    title: "Accounts & spending",
    features: [
      ["Cash, bank accounts & cards", "Track checking, savings, cash and credit cards together. Update balances and available credit as you go.", "both"],
      ["Pending checks & deposits", "Keep track of checks you’ve written and deposits you’re waiting on, then mark them cleared.", "both"],
      ["Transactions & splits", "Record purchases and income, search your history and edit entries in batches. Split one receipt across groceries and household supplies.", "both"],
      ["Custom tags", "Tag flights, meals and gas with the same trip name to see the whole cost without changing your envelopes.", "both"],
      ["Recurring bills & subscriptions", "Find patterns in past transactions, review recurring payments and get reminders about upcoming expenses.", "premium"],
    ],
  },
  {
    id: "imports",
    title: "Imports & review",
    features: [
      ["File uploads", "Upload CSV, Excel, PDF, QuickBooks or Quicken files from your bank or card. If a row can’t be read, you’ll see it and can fix it.", "both"],
      ["Merchant names & categories", "Group different descriptions for the same store and reuse categorization rules so familiar purchases are easier to sort.", "both"],
      ["Duplicate checks", "Review possible matches, correct split amounts and choose which transactions to keep before adding them to the budget.", "both"],
      ["Automatic email imports", "Forward bank emails with supported transaction attachments. The entries wait in your queue for review.", "premium"],
      ["Bank connections", "Where Plaid is available for your budget and bank, sync balances and bring posted transactions into the same review queue.", "premium"],
      ["AI categorization", "Get suggested envelopes for imported purchases, then correct any you disagree with. Daily usage limits apply.", "premium"],
    ],
  },
  {
    id: "reports",
    title: "Reports & staying caught up",
    features: [
      ["Spending reports", "Compare time periods, see spending by envelope or merchant and open the purchases behind a total. Tag reports are also available in the classic view.", "both"],
      ["The next thing to do", "In the new interface, the home page shows what needs you next, like purchases to review or an envelope to cover. When nothing’s left, it says you’re caught up.", "both"],
      ["Advanced reporting", "Monthly plan check compares three full months of spending across everyday envelopes with your saved budgets. In Classic, Category Reports shows year-to-date spending and trends.", "premium"],
      ["Budget assistant", "Ask questions like “What changed in my grocery spending last month?” Explore your own budget data and save reports to revisit. Usage limits apply.", "premium"],
    ],
  },
  {
    id: "future",
    title: "Savings, debt & assets",
    features: [
      ["Investments & property", "Record investments, retirement accounts, vehicles and property separately from spendable cash. For property estimates, connect your own RentCast account.", "both"],
      ["Savings goals", "Link a goal to an envelope or an investment and track your progress toward a target amount.", "premium"],
      ["Debt payoff", "Follow the balance you owe on a card or loan alongside the money you’ve set aside for payments.", "premium"],
      ["Loans & mortgages", "Track balances and review payment schedules to see how much of a payment goes to interest and principal.", "premium"],
      ["Net worth & retirement", "See assets and debts together. Explore how different assumptions about income and retirement could change your projections.", "premium"],
    ],
  },
  {
    id: "sharing",
    title: "Sharing & data",
    features: [
      ["Shared budgets", "Invite someone to view your budget or give them permission to edit it with you. Switch between personal and shared budgets.", "both"],
      ["Notifications", "Choose which available alerts you receive by email or on your device. Some reminders depend on the tools you’ve turned on.", "both"],
      ["Budget preferences", "Choose a light, dark or system theme and turn optional budget tools on as you need them.", "both"],
      ["Backups, exports & restores", "Export a copy or restore a saved budget. Keep up to 3 backups on Free and 10 on Premium.", "both"],
      ["Developer API", "Budget owners can create keys with specific permissions for personal tools and dashboards. A read-only reporting API is available too.", "premium"],
    ],
  },
];
