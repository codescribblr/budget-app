import React from 'react';

export const HELP_CONTENT = {
  monthly_funding_tracking: {
    title: 'Monthly Funding Tracking',
    tooltip: 'Track how much you\'ve funded to each category this month, separate from the current balance.',
    description: 'Monthly Funding Tracking prevents refunding already-paid bills by tracking "funded this month" separately from "current balance".',
    sections: [
      {
        title: 'What is Monthly Funding Tracking?',
        content: (
          <>
            <p>
              This feature tracks how much money you've allocated to each category <strong>this month</strong>,
              separate from the current balance in the envelope.
            </p>
            <p className="mt-2">
              <strong>Example:</strong> You allocate $1,000 to your mortgage category and pay the bill.
              The balance is now $0, but the system remembers you already funded $1,000 this month.
              When you get another paycheck, it won't try to refund the mortgage.
            </p>
          </>
        ),
      },
      {
        title: 'Who Should Use This?',
        content: (
          <ul className="list-disc list-inside space-y-1">
            <li>Anyone who gets multiple paychecks per month</li>
            <li>People with variable income who allocate funds incrementally</li>
            <li>Users who want to see funding progress throughout the month</li>
          </ul>
        ),
      },
      {
        title: 'How It Works',
        content: (
          <ol className="list-decimal list-inside space-y-1">
            <li>Each time you allocate money to a category, it's recorded for the current month</li>
            <li>The system tracks both "current balance" and "funded this month"</li>
            <li>Progress bars show funding progress vs. monthly target</li>
            <li>On the 1st of each month, funding tracking resets automatically</li>
          </ol>
        ),
      },
    ],
  },

  category_types: {
    title: 'Category Types',
    tooltip: 'Choose how to budget for monthly spending, yearly costs or a reserve.',
    description: 'In the new look, open Envelopes, select an envelope and choose Details to set its Purpose.',
    sections: [
      {
        title: 'Choose a purpose',
        content: (
          <div className="space-y-3">
            <div>
              <strong>Spend each month</strong>
              <p className="text-muted-foreground">
                Set a monthly budget for expenses like groceries. With at least three full months
                of history, Jarback can suggest whether to raise, lower or keep that amount.
              </p>
            </div>
            <div>
              <strong>Save for yearly costs</strong>
              <p className="text-muted-foreground">
                Enter the yearly target or the monthly budget. Jarback calculates the other amount.
                A $600 annual premium works out to $50 a month. Suggestions use a full year of spending.
              </p>
            </div>
            <div>
              <strong>Build a reserve</strong>
              <p className="text-muted-foreground">
                Choose a target balance and how much to set aside each month. Overview shows
                how much more you need to reach your target.
              </p>
            </div>
            <p>Classic calls these Monthly Expense, Accumulation and Target Balance, in that order.</p>
          </div>
        ),
      },
      {
        title: 'Review your monthly plan',
        content: (
          <>
            <p>
              In the new look, your monthly plan is part of <strong>Envelopes</strong>. Try a new amount
              to see how the total compares with projected income. You can check
              {' '}<strong>Activity</strong> or switch envelopes without losing your edits.
            </p>
            <p className="mt-2">
              On a phone, tap <strong>Done</strong> to return to the list. Choose <strong>Review changes</strong>,
              then <strong>Save changes</strong>. Your envelope balances stay the same.
            </p>
          </>
        ),
      },
    ],
  },

  priority_system: {
    title: 'Priority System',
    tooltip: 'Assign priorities (1-10) to categories to control funding order when money is limited.',
    description: 'Choose which envelopes get first priority when Jarback suggests how to divide a paycheck.',
    sections: [
      {
        title: 'How Priorities Work',
        content: (
          <>
            <p>
              In the new look, select an envelope in <strong>Envelopes</strong> and open <strong>Details</strong>.
              Set <strong>Funding priority</strong> from 1 (first) to 10 (last). In Classic, this field is called <strong>Priority</strong>.
            </p>
            <p className="mt-2">
              If you give groceries priority 2 and entertainment priority 8, Smart Allocation
              suggests funding groceries first. You can change the amounts before you confirm.
            </p>
          </>
        ),
      },
      {
        title: 'Recommended Priorities',
        content: (
          <ul className="list-disc list-inside space-y-1">
            <li><strong>1-2:</strong> Essential bills (mortgage, utilities, insurance)</li>
            <li><strong>3-4:</strong> Food and transportation</li>
            <li><strong>5-6:</strong> Debt payments and savings</li>
            <li><strong>7-8:</strong> Discretionary spending</li>
            <li><strong>9-10:</strong> Nice-to-haves and luxuries</li>
          </ul>
        ),
      },
    ],
  },

  smart_allocation: {
    title: 'Smart Allocation',
    tooltip: 'Preview how to divide a paycheck based on your priorities and what’s left to fund this month.',
    description: 'Smart Allocation suggests how much money to put into each envelope now. You decide how much to allocate.',
    sections: [
      {
        title: 'In the new look',
        content: (
          <>
            <ol className="list-decimal list-inside space-y-1">
              <li>Open <strong>Allocate paycheck</strong> and enter the amount you want to allocate.</li>
              <li>Choose <strong>Suggest by priority</strong>. If priorities are off, the button says <strong>Suggest within amount</strong>.</li>
              <li>Adjust the amounts in <strong>Fund now</strong>, then choose <strong>Review allocation</strong>.</li>
              <li>Check the total and choose <strong>Allocate</strong> to confirm.</li>
            </ol>
            <p className="mt-2">
              Funding adds money to your envelope balances. The suggestions in <strong>Envelopes</strong> help
              you set monthly budgets. They don’t move money.
            </p>
          </>
        ),
      },
      {
        title: 'In Classic',
        content: (
          <p>
            In <strong>Money Movement</strong>, open <strong>Allocate to Envelopes</strong> and choose
            {' '}<strong>Smart Allocation</strong>. Enter an amount and choose <strong>Calculate</strong>.
            Review the suggested amounts before choosing <strong>Apply Allocation</strong>.
          </p>
        ),
      },
    ],
  },

  income_buffer: {
    title: 'Income Buffer',
    tooltip: 'Smooth irregular income by storing large payments and releasing funds monthly.',
    description: 'The Income Buffer helps you create a regular monthly rhythm even with irregular income.',
    sections: [
      {
        title: 'What is an Income Buffer?',
        content: (
          <>
            <p>
              An Income Buffer is a special category that holds excess income and releases it to you
              in regular monthly amounts, creating predictability from irregular income.
            </p>
            <p className="mt-2">
              <strong>Example:</strong> You earn $10,000 in January but $2,000 in February. The buffer
              stores the January surplus and supplements February's income, giving you $6,000 each month.
            </p>
          </>
        ),
      },
    ],
  },

  advanced_reporting: {
    title: 'Advanced Reporting',
    tooltip: 'Detailed reports and analytics for income volatility, funding consistency, and spending patterns.',
    description: 'Advanced Reporting provides insights into your budgeting patterns and financial health.',
    sections: [
      {
        title: 'Questions it answers',
        content: (
          <>
            <p>In the new look, open <strong>Reports</strong>:</p>
            <ul className="list-disc list-inside space-y-1 mt-2">
              <li><strong>Spending review</strong> shows if this month is running ahead of your usual pace.</li>
              <li><strong>Trends</strong> shows which envelopes and merchants cost more or less than before, and why.</li>
              <li><strong>Plan check</strong> counts how often you go over plan and suggests amounts to change.</li>
              <li><strong>One envelope</strong> shows where its money goes, what’s typical, and what stands out.</li>
            </ul>
            <p className="mt-2">
              You can review 3, 6 or 12 months of one envelope in <strong>Envelopes</strong> even with Advanced Reporting turned off.
            </p>
          </>
        ),
      },
      {
        title: 'Available Reports',
        content: (
          <ul className="list-disc list-inside space-y-1">
            <li>Income volatility analysis</li>
            <li>Funding consistency by category</li>
            <li>Spending patterns over time</li>
            <li>Category performance metrics</li>
            <li>Budget vs. actual comparisons</li>
          </ul>
        ),
      },
    ],
  },

  ai_chat: {
    title: 'AI Features',
    tooltip: 'Enable AI-powered features including transaction categorization, financial insights, and chat assistant.',
    description: 'AI Features use advanced machine learning to help automate categorization, generate insights, and answer questions about your finances.',
    sections: [
      {
        title: 'What\'s Included',
        content: (
          <div className="space-y-3">
            <div>
              <strong>Transaction Categorization</strong>
              <p className="text-muted-foreground">
                Automatically categorize uncategorized transactions during import. The AI analyzes merchant names, 
                descriptions, and amounts to suggest appropriate categories based on your existing categorization patterns.
              </p>
            </div>
            <div>
              <strong>Financial Insights</strong>
              <p className="text-muted-foreground">
                Get monthly AI-generated insights about your spending patterns, budget performance, and savings 
                opportunities. Insights appear in the dashboard widget and are updated daily.
              </p>
            </div>
            <div>
              <strong>AI Chat Assistant</strong>
              <p className="text-muted-foreground">
                Ask questions about your budget, spending, goals, and financial patterns. The assistant understands 
                your complete financial picture and can provide personalized recommendations.
              </p>
            </div>
          </div>
        ),
      },
      {
        title: 'How It Works',
        content: (
          <ol className="list-decimal list-inside space-y-2">
            <li>
              <strong>Transaction Categorization:</strong> When importing transactions, uncategorized items are 
              automatically analyzed and assigned to categories based on patterns from your past transactions.
            </li>
            <li>
              <strong>Financial Insights:</strong> The AI analyzes your spending, budget, and goals to generate 
              monthly insights with actionable recommendations.
            </li>
            <li>
              <strong>Chat Assistant:</strong> Ask questions in natural language about your finances. The AI 
              has access to your transactions, categories, goals, and budget to provide contextual answers.
            </li>
            <li>
              <strong>Learning:</strong> The AI learns from your manual corrections and category choices to 
              improve suggestions over time.
            </li>
          </ol>
        ),
      },
      {
        title: 'Daily Limits',
        content: (
          <div className="space-y-2">
            <p>
              To ensure fair usage and maintain service quality, AI features have daily limits:
            </p>
            <ul className="list-disc list-inside space-y-1">
              <li><strong>Chat:</strong> 15 queries per day</li>
              <li><strong>Categorization:</strong> 5 import sessions per day</li>
              <li><strong>Dashboard Insights:</strong> 1 generation per day</li>
            </ul>
            <p className="mt-2 text-sm text-muted-foreground">
              Limits reset daily at midnight UTC. You can always review and manually adjust AI suggestions.
            </p>
          </div>
        ),
      },
      {
        title: 'Accuracy & Review',
        content: (
          <div className="space-y-2">
            <p>
              AI suggestions are designed to be helpful, but they're not always perfect. Always review AI 
              categorizations before importing transactions.
            </p>
            <ul className="list-disc list-inside space-y-1">
              <li>AI categorizations are marked with a sparkles icon (✨) for easy identification</li>
              <li>You can accept, modify, or reject any AI suggestion</li>
              <li>Manual corrections help the AI learn your preferences</li>
              <li>Rule-based categorization still runs as a backup</li>
            </ul>
          </div>
        ),
      },
      {
        title: 'Privacy & Data',
        content: (
          <div className="space-y-2">
            <p>
              Your financial data privacy is important:
            </p>
            <ul className="list-disc list-inside space-y-1">
              <li>Transaction data is sent to Google's Gemini AI service for processing</li>
              <li>Data is used only for categorization and insights generation</li>
              <li>We do not store your data with third-party AI services beyond what's necessary for processing</li>
              <li>You can disable AI features at any time in Settings</li>
              <li>When disabled, no data is sent to AI services</li>
            </ul>
            <p className="mt-2 text-sm text-muted-foreground">
              AI features require an active Premium subscription. Disabling this feature turns off all AI 
              functionality across the app.
            </p>
          </div>
        ),
      },
    ],
  },

  retirement_planning: {
    title: 'Retirement Planning',
    tooltip: 'Project your future net worth and plan for retirement based on your assets, loans, income growth, Social Security, RMDs, and historical trends.',
    description: 'Retirement Planning helps you visualize your financial future by projecting your net worth over time, taking into account retirement income, Social Security benefits, Required Minimum Distributions (RMDs), and distribution planning.',
    sections: [
      {
        title: 'What is Retirement Planning?',
        content: (
          <>
            <p>
              Retirement Planning is a comprehensive forecasting tool that projects your future net worth based on your current financial situation, 
              including assets, loans, income growth, retirement age, Social Security benefits, and Required Minimum Distributions (RMDs).
            </p>
            <p className="mt-2">
              <strong>Key Features:</strong>
            </p>
            <ul className="list-disc list-inside space-y-1 mt-1">
              <li>Project net worth up to age 90 (or custom forecast age)</li>
              <li>Model retirement income including Social Security and other retirement income</li>
              <li>Calculate and apply Required Minimum Distributions (RMDs) from retirement accounts</li>
              <li>Plan distribution strategies from liquid and illiquid assets</li>
              <li>Track when cash runs out and when distributions are needed</li>
              <li>Add timeline events like asset liquidations, windfalls, or expense changes</li>
            </ul>
          </>
        ),
      },
      {
        title: 'Getting Started',
        content: (
          <ol className="list-decimal list-inside space-y-2">
            <li>
              <strong>Set Your Birth Year:</strong> The first time you access Retirement Planning, you'll be prompted to enter your birth year. 
              This is essential for calculating your age and retirement timeline.
            </li>
            <li>
              <strong>Configure Forecast Settings:</strong> Set your retirement age, forecast timeline (default: age 90), income growth rate, 
              savings rate, and inflation assumptions.
            </li>
            <li>
              <strong>Set Up Retirement Income:</strong> Configure Social Security start age and benefit level, plus any other retirement income sources.
            </li>
            <li>
              <strong>Mark RMD-Qualified Assets:</strong> For retirement accounts subject to Required Minimum Distributions, mark them as RMD-qualified 
              in your Non-Cash Assets settings.
            </li>
            <li>
              <strong>Add Timeline Events:</strong> Optionally add one-time events like asset liquidations, windfalls, or expense changes that will 
              affect your forecast.
            </li>
          </ol>
        ),
      },
      {
        title: 'Understanding the Forecast',
        content: (
          <div className="space-y-3">
            <div>
              <strong>Net Worth Projection</strong>
              <p className="text-muted-foreground">
                The forecast calculates your net worth year by year, accounting for income growth, savings, asset appreciation, 
                loan paydowns, and distributions. You'll see both historical net worth (from past snapshots) and projected future net worth.
              </p>
            </div>
            <div>
              <strong>Retirement Transition</strong>
              <p className="text-muted-foreground">
                At your retirement age, work income stops and retirement income begins. The forecast accounts for Social Security 
                (which may start at a different age), other retirement income, and any savings you continue to make after retirement.
              </p>
            </div>
            <div>
              <strong>Distribution Planning</strong>
              <p className="text-muted-foreground">
                When your cash accounts would go negative, the forecast automatically calculates distributions needed from your assets. 
                It prioritizes liquid non-RMD assets first, then liquid RMD assets, and finally illiquid RMD assets when RMDs are required.
              </p>
            </div>
            <div>
              <strong>Required Minimum Distributions (RMDs)</strong>
              <p className="text-muted-foreground">
                For assets marked as RMD-qualified, the forecast calculates and applies Required Minimum Distributions starting at age 73 
                (or your configured RMD age). RMDs are calculated using IRS Uniform Lifetime Table factors.
              </p>
            </div>
          </div>
        ),
      },
      {
        title: 'Key Metrics & Charts',
        content: (
          <div className="space-y-3">
            <div>
              <strong>Summary Metrics</strong>
              <ul className="list-disc list-inside space-y-1 mt-1 text-muted-foreground">
                <li>Current Net Worth: Your net worth today</li>
                <li>Projected Net Worth: Estimated net worth at the end of the forecast period</li>
                <li>Net Worth Change: Dollar amount and percentage change over the forecast period</li>
                <li>Distribution Start Year: When you'll need to start taking distributions from assets</li>
                <li>Cash Runs Out Year: When your cash accounts would go negative without distributions</li>
              </ul>
            </div>
            <div>
              <strong>Forecast Charts</strong>
              <ul className="list-disc list-inside space-y-1 mt-1 text-muted-foreground">
                <li>Net Worth Forecast: Shows historical and projected net worth over time</li>
                <li>Net Worth Breakdown: Shows how accounts, assets, credit cards, and loans change over time</li>
                <li>Retirement Marker: Visual indicator showing when you plan to retire</li>
                <li>Timeline Events: White vertical lines marking one-time events</li>
              </ul>
            </div>
          </div>
        ),
      },
      {
        title: 'Best Practices',
        content: (
          <ul className="list-disc list-inside space-y-1">
            <li><strong>Keep Data Updated:</strong> Regularly update your asset values, account balances, and loan balances for accurate projections</li>
            <li><strong>Use Conservative Estimates:</strong> Use conservative growth rates and return assumptions - actual results will vary</li>
            <li><strong>Review Annually:</strong> Review and update your forecast settings annually or when your financial situation changes</li>
            <li><strong>Test Different Scenarios:</strong> Adjust retirement age, savings rates, and income growth to see how different choices affect your future</li>
            <li><strong>Plan for Distributions:</strong> Pay attention to when distributions start and plan accordingly for tax implications</li>
            <li><strong>Consider Timeline Events:</strong> Add major life events like selling a house, receiving an inheritance, or changing expenses</li>
          </ul>
        ),
      },
      {
        title: 'Limitations & Notes',
        content: (
          <div className="space-y-2">
            <p>
              <strong>Forecasts are estimates, not guarantees:</strong>
            </p>
            <ul className="list-disc list-inside space-y-1 text-muted-foreground">
              <li>Actual market returns will differ from estimated returns</li>
              <li>Social Security benefits are estimated based on your current income</li>
              <li>RMD calculations use simplified IRS table factors</li>
              <li>Inflation and income growth are linear projections</li>
              <li>Life events and market changes aren't predictable</li>
            </ul>
            <p className="mt-2">
              Use Retirement Planning as a tool to understand trends and plan for the future, but always consult with a financial advisor 
              for personalized retirement planning advice.
            </p>
          </div>
        ),
      },
    ],
  },

  automatic_imports: {
    title: 'Automatic Imports',
    tooltip: 'Set up automatic transaction imports from your bank accounts via email forwarding or API integrations.',
    description: 'Automatic Imports allows you to connect your bank accounts and automatically import transactions without manual file uploads.',
    sections: [
      {
        title: 'What is Automatic Imports?',
        content: (
          <>
            <p>
              Automatic Imports eliminates the need to manually download and upload transaction files. 
              Instead, transactions are automatically fetched from your bank accounts and queued for review before being added to your budget.
            </p>
            <p className="mt-2">
              <strong>Two Integration Methods:</strong>
            </p>
            <ul className="list-disc list-inside space-y-1 mt-1">
              <li><strong>Email Forwarding:</strong> Forward bank statements or transaction emails to a special address</li>
              <li><strong>API Integration:</strong> Where available, use Plaid to sync posted transactions and balances</li>
            </ul>
          </>
        ),
      },
      {
        title: 'How It Works',
        content: (
          <ol className="list-decimal list-inside space-y-2">
            <li>
              <strong>Set Up Integration:</strong> Choose email forwarding or an available bank connection
              and configure which accounts to import from
            </li>
            <li>
              <strong>Transactions Are Queued:</strong> When new transactions are detected, they're added to 
              the import queue for review - nothing is automatically imported
            </li>
            <li>
              <strong>Review & Approve:</strong> Go to the Import Queue page to review transactions, assign categories, 
              and approve them for import
            </li>
            <li>
              <strong>Automatic Processing:</strong> Transactions are automatically categorized using your merchant rules 
              and AI categorization (if enabled)
            </li>
          </ol>
        ),
      },
      {
        title: 'Email Forwarding Setup',
        content: (
          <div className="space-y-2">
            <p>
              <strong>Step 1:</strong> Create an email import setup in Settings → Automatic Imports
            </p>
            <p>
              <strong>Step 2:</strong> Copy the forwarding address from your email import setup.
            </p>
            <p>
              <strong>Step 3:</strong> Forward transaction emails or bank statements to this address
            </p>
            <p>
              <strong>Step 4:</strong> The app reads the transactions from the attached file
            </p>
            <p className="mt-2 text-sm text-muted-foreground">
              Supported files: CSV, Excel (XLSX, XLS), PDF statements, QuickBooks (QBO, IIF) and Quicken (QFX, OFX, QIF)
            </p>
          </div>
        ),
      },
      {
        title: 'Transaction Queue & Review',
        content: (
          <div className="space-y-2">
            <p>
              All imported transactions go through a review queue before being added to your budget:
            </p>
            <ul className="list-disc list-inside space-y-1">
              <li><strong>Batch Review:</strong> Transactions are grouped by import source and date range</li>
              <li><strong>Categorization:</strong> Transactions are pre-categorized using merchant rules and AI</li>
              <li><strong>Account Mapping:</strong> Transactions are matched to the accounts and credit cards in your budget</li>
              <li><strong>Approval Required:</strong> You must review and approve batches before they're imported</li>
              <li><strong>Edit Before Import:</strong> Change categories, amounts, dates, or accounts before approving</li>
            </ul>
            <p className="mt-2 text-sm text-muted-foreground">
              This two-step process ensures accuracy and prevents incorrect transactions from being added to your budget.
            </p>
          </div>
        ),
      },
      {
        title: 'Security & Privacy',
        content: (
          <div className="space-y-2">
            <p>
              Your financial data security is our top priority:
            </p>
            <ul className="list-disc list-inside space-y-1">
              <li><strong>Email:</strong> Each budget gets its own encrypted import address</li>
              <li><strong>API Integrations:</strong> Use bank-level security (OAuth) - we never see your login credentials</li>
              <li><strong>Read-Only Access:</strong> Integrations can only read transactions, never move money</li>
              <li><strong>Data Storage:</strong> All transaction data is encrypted at rest</li>
              <li><strong>You Control Everything:</strong> You can disconnect integrations or delete import setups at any time</li>
            </ul>
            <p className="mt-2 text-sm text-muted-foreground">
              Automatic Imports requires a Premium subscription. You can disable this feature at any time in Settings → Features.
            </p>
          </div>
        ),
      },
    ],
  },

  tags: {
    title: 'Tags',
    tooltip: 'Assign custom tags to transactions for flexible categorization, filtering, and reporting beyond categories and merchants.',
    description: 'Tags provide a flexible, user-defined way to categorize and filter transactions beyond the existing category and merchant systems.',
    sections: [
      {
        title: 'What are Tags?',
        content: (
          <>
            <p>
              Tags are custom labels you can assign to transactions to track specific attributes, projects, 
              or classifications that don't fit into your category or merchant structure.
            </p>
            <p className="mt-2">
              <strong>Example Use Cases:</strong>
            </p>
            <ul className="list-disc list-inside space-y-1 mt-1">
              <li><strong>Rental Property Tracking:</strong> Tag all expenses related to "124 Irene Circle" to track property-specific costs</li>
              <li><strong>Project Tracking:</strong> Tag transactions related to specific projects or clients</li>
              <li><strong>Tax Preparation:</strong> Tag transactions for tax categories (e.g., "Business Expense", "Medical", "Charitable")</li>
              <li><strong>Event Tracking:</strong> Tag expenses related to specific events or trips</li>
              <li><strong>Custom Classifications:</strong> Any user-defined grouping that doesn't fit categories or merchants</li>
            </ul>
          </>
        ),
      },
      {
        title: 'How Tags Work',
        content: (
          <ol className="list-decimal list-inside space-y-2">
            <li>
              <strong>Create Tags:</strong> Go to the Tags page to create custom tags with names, colors, and optional descriptions
            </li>
            <li>
              <strong>Assign to Transactions:</strong> When editing or creating transactions, use the tag selector to assign one or more tags
            </li>
            <li>
              <strong>Tag One Split:</strong> When a transaction has more than one split, choose "Tag this split" under a split to tag only that amount. Two splits can use the same category with different tags
            </li>
            <li>
              <strong>Filter by Tags:</strong> Use tags to filter transactions in the Transactions page or search by tag name
            </li>
            <li>
              <strong>Tag Rules:</strong> Set up automatic tag assignment rules based on merchant, category, or description patterns
            </li>
            <li>
              <strong>Tag Reports:</strong> View spending reports filtered by tags to analyze spending patterns across your custom classifications
            </li>
          </ol>
        ),
      },
      {
        title: 'Tag Management',
        content: (
          <div className="space-y-3">
            <div>
              <strong>Creating Tags</strong>
              <p className="text-muted-foreground">
                Create tags from the Tags page or inline when assigning tags to transactions. Each tag can have:
              </p>
              <ul className="list-disc list-inside space-y-1 mt-1">
                <li>A unique name</li>
                <li>An optional color for visual identification</li>
                <li>An optional description</li>
              </ul>
            </div>
            <div>
              <strong>Editing Tags</strong>
              <p className="text-muted-foreground">
                Edit tag names, colors, or descriptions at any time. Changes apply to all transactions using that tag.
              </p>
            </div>
            <div>
              <strong>Merging Tags</strong>
              <p className="text-muted-foreground">
                If you have duplicate or similar tags, you can merge them. All transactions using the merged tags will be updated automatically.
              </p>
            </div>
            <div>
              <strong>Deleting Tags</strong>
              <p className="text-muted-foreground">
                When deleting a tag, you'll see how many transactions are using it. The tag will be removed from all transactions, but the transactions themselves remain unchanged.
              </p>
            </div>
          </div>
        ),
      },
      {
        title: 'Tag Rules',
        content: (
          <div className="space-y-2">
            <p>
              Tag Rules automatically assign tags to transactions based on patterns you define:
            </p>
            <ul className="list-disc list-inside space-y-1">
              <li><strong>Merchant-based:</strong> Automatically tag transactions from specific merchants</li>
              <li><strong>Category-based:</strong> Tag all transactions in certain categories</li>
              <li><strong>Description-based:</strong> Tag transactions containing specific keywords in descriptions</li>
              <li><strong>Combined Rules:</strong> Create complex rules using multiple conditions</li>
            </ul>
            <p className="mt-2">
              Tag Rules run automatically when transactions are imported or created, saving you time on manual tagging.
            </p>
          </div>
        ),
      },
      {
        title: 'Tag Reporting',
        content: (
          <div className="space-y-2">
            <p>
              Tag Reports provide insights into spending patterns by your custom tags:
            </p>
            <ul className="list-disc list-inside space-y-1">
              <li><strong>Spending by Tag:</strong> See total spending for each tag over any time period</li>
              <li><strong>Tag Trends:</strong> Track how spending changes over time for specific tags</li>
              <li><strong>Multi-Tag Analysis:</strong> Compare spending across multiple tags</li>
              <li><strong>Tag Breakdowns:</strong> See which categories or merchants are associated with each tag</li>
            </ul>
            <p className="mt-2">
              Tag Reports help you understand spending patterns that might not be visible when looking only at categories or merchants.
            </p>
            <p className="mt-2">
              A tag on a split counts only that split. A tag on the whole transaction counts the full amount. For example, a $100
              purchase split into $60 tagged "Irene" and $40 tagged "Killarney" adds $60 to one tag and $40 to the other.
            </p>
            <p className="mt-2">
              Money with two tags shows up under both of them, but the overall total counts it once.
            </p>
            <p className="text-sm text-muted-foreground mt-2">
              Access Tag Reports from the Reports menu or by clicking on a tag in the Tags page.
            </p>
          </div>
        ),
      },
      {
        title: 'Best Practices',
        content: (
          <ul className="list-disc list-inside space-y-1">
            <li><strong>Keep it Simple:</strong> Don't create too many tags - aim for 10-20 meaningful tags</li>
            <li><strong>Use Consistent Naming:</strong> Establish a naming convention (e.g., "Property: 124 Irene Circle" vs "124 Irene Circle")</li>
            <li><strong>Leverage Tag Rules:</strong> Set up rules for common patterns to reduce manual tagging</li>
            <li><strong>Review Regularly:</strong> Periodically review and merge duplicate tags to keep your tag list clean</li>
            <li><strong>Combine with Categories:</strong> Tags work alongside categories - use categories for budgeting and tags for tracking</li>
          </ul>
        ),
      },
    ],
  },

  recurring_transactions: {
    title: 'Subscriptions & Bills',
    tooltip: 'Finds what repeats in your transactions and tells you when a price goes up.',
    description: 'Subscriptions & Bills looks through your transactions, works out what repeats, and speaks up when something is due or costs more. There is nothing to set up.',
    sections: [
      {
        title: 'What it does',
        content: (
          <>
            <p>
              It keeps one list of everything you pay on a schedule: streaming, phone, rent, utilities, insurance,
              memberships and yearly renewals. For each one you can see what it costs, when it&apos;s due next, and
              every payment so far.
            </p>
            <p className="mt-2">
              Paychecks aren&apos;t on this list. They&apos;re on the Income page.
            </p>
          </>
        ),
      },
      {
        title: 'How it finds them',
        content: (
          <ul className="list-disc list-inside space-y-1">
            <li><strong>By itself:</strong> it checks every day, and again when you open the page after adding transactions.</li>
            <li><strong>Known subscriptions:</strong> one charge from a service like Netflix is enough.</li>
            <li><strong>Other bills:</strong> it takes about three charges on a steady schedule, or two for a yearly one.</li>
            <li><strong>Regular shopping doesn&apos;t count:</strong> buying groceries every Friday isn&apos;t a bill.</li>
          </ul>
        ),
      },
      {
        title: 'If something looks wrong',
        content: (
          <ul className="list-disc list-inside space-y-1">
            <li><strong>It isn&apos;t a bill:</strong> open it and choose &quot;Hide it&quot;. You can bring it back from the bottom of the list.</li>
            <li><strong>Not sure:</strong> these are guesses. Answer them if you like, or leave them alone. They never send alerts.</li>
            <li><strong>Looks stopped:</strong> these quit charging you. You don&apos;t need to do anything.</li>
          </ul>
        ),
      },
      {
        title: 'Alerts',
        content: (
          <div className="space-y-2">
            <ul className="list-disc list-inside space-y-1">
              <li><strong>Weekly roundup:</strong> one message with everything due in the next 7 days. Yearly renewals also show up about two weeks ahead.</li>
              <li><strong>A price went up:</strong> a fixed price rose by 50¢ or more.</li>
              <li><strong>Much higher than usual:</strong> a bill came in well above what&apos;s normal for it.</li>
            </ul>
            <p>
              You&apos;ll get one message a day at most for each budget. Choose which alerts you get, and which day the roundup comes, under
              Subscriptions &amp; bills, then Alerts. You can also turn alerts off for a single item. Every email has a
              link to a page where you can switch off anything that was in it.
            </p>
          </div>
        ),
      },
      {
        title: 'Moving from Recurring Transactions',
        content: (
          <p>
            If you used the older Recurring Transactions page, you&apos;ll be offered the switch when you open
            Subscriptions &amp; bills. The ones you confirmed come with you, the ones you dismissed stay hidden, and
            the old alerts turn off so you never get both. Nothing is deleted, and you can switch back from the
            Alerts page.
          </p>
        ),
      },
    ],
  },

  non_cash_assets: {
    title: 'Non-Cash Assets',
    tooltip: 'Track investment accounts, retirement accounts, real estate, vehicles, and other non-cash assets.',
    description: 'Non-Cash Assets allows you to track investments, retirement accounts, real estate, vehicles, and other assets that aren\'t cash-based accounts. These assets are included in net worth calculations and retirement planning forecasts.',
    sections: [
      {
        title: 'What are Non-Cash Assets?',
        content: (
          <>
            <p>
              Non-Cash Assets are valuable items you own that aren't cash or cash-equivalent accounts. These assets 
              are important for calculating your net worth and planning for retirement, but they're separate from 
              the cash accounts in your budget.
            </p>
            <p className="mt-2">
              <strong>Common Examples:</strong>
            </p>
            <ul className="list-disc list-inside space-y-1 mt-1">
              <li>Investment accounts (stocks, bonds, mutual funds)</li>
              <li>Retirement accounts (401(k), IRA, Roth IRA, 403(b))</li>
              <li>Real estate (primary residence, rental properties, land)</li>
              <li>Vehicles (cars, trucks, motorcycles, boats)</li>
              <li>Collectibles (art, jewelry, antiques)</li>
              <li>Other valuable assets (equipment, business assets)</li>
            </ul>
          </>
        ),
      },
      {
        title: 'Why Track Non-Cash Assets?',
        content: (
          <div className="space-y-3">
            <div>
              <strong>Net Worth Calculation</strong>
              <p className="text-muted-foreground">
                Your net worth includes both cash accounts and non-cash assets. Tracking these assets gives you a 
                complete picture of your financial health.
              </p>
            </div>
            <div>
              <strong>Retirement Planning</strong>
              <p className="text-muted-foreground">
                Retirement accounts and investments are crucial for retirement planning. The forecast feature uses 
                your asset values to project your future net worth and plan distributions.
              </p>
            </div>
            <div>
              <strong>Asset Growth Tracking</strong>
              <p className="text-muted-foreground">
                Track how your investments and assets grow over time. Set estimated returns to see projected growth 
                in retirement forecasts.
              </p>
            </div>
          </div>
        ),
      },
      {
        title: 'Adding and Managing Assets',
        content: (
          <ol className="list-decimal list-inside space-y-2">
            <li>
              <strong>Add an Asset:</strong> Go to the Non-Cash Assets page and click "Add Asset". Choose the asset 
              type and enter details like name, current value, and purchase date.
            </li>
            <li>
              <strong>Set Asset Properties:</strong> Configure whether the asset is liquid (easily converted to cash), 
              RMD-qualified (subject to Required Minimum Distributions), and estimated return percentage.
            </li>
            <li>
              <strong>Update Values:</strong> Regularly update asset values to keep your net worth accurate. You can 
              update values from the asset list or detail page.
            </li>
            <li>
              <strong>View Details:</strong> Click on any asset to see its detail page with history, transactions, 
              and related information.
            </li>
            <li>
              <strong>Delete Assets:</strong> Remove assets you no longer own. Historical data is preserved for 
              reporting purposes.
            </li>
          </ol>
        ),
      },
      {
        title: 'Asset Types',
        content: (
          <div className="space-y-3">
            <div>
              <strong>Investment Accounts</strong>
              <p className="text-muted-foreground">
                Brokerage accounts, stocks, bonds, mutual funds, ETFs. These are typically liquid and can have 
                estimated returns set for forecasting.
              </p>
            </div>
            <div>
              <strong>Retirement Accounts</strong>
              <p className="text-muted-foreground">
                401(k), IRA, Roth IRA, 403(b), and other retirement accounts. Mark these as RMD-qualified if they 
                require Required Minimum Distributions. These are typically liquid but have withdrawal restrictions.
              </p>
            </div>
            <div>
              <strong>Real Estate</strong>
              <p className="text-muted-foreground">
                Primary residence, rental properties, land, commercial real estate. These are typically illiquid 
                (not easily converted to cash). You can set estimated appreciation rates for forecasting.
              </p>
            </div>
            <div>
              <strong>Vehicles</strong>
              <p className="text-muted-foreground">
                Cars, trucks, motorcycles, boats, RVs. These typically depreciate over time. Set negative estimated 
                returns to reflect depreciation.
              </p>
            </div>
            <div>
              <strong>Other Assets</strong>
              <p className="text-muted-foreground">
                Collectibles, equipment, business assets, or any other valuable items. Configure liquidity and 
                estimated returns based on the asset type.
              </p>
            </div>
          </div>
        ),
      },
      {
        title: 'Liquidity and RMD Settings',
        content: (
          <div className="space-y-3">
            <div>
              <strong>Liquid Assets</strong>
              <p className="text-muted-foreground">
                Assets that can be easily converted to cash (like investment accounts). These are prioritized when 
                calculating distributions in retirement planning forecasts.
              </p>
            </div>
            <div>
              <strong>Illiquid Assets</strong>
              <p className="text-muted-foreground">
                Assets that are harder to convert to cash (like real estate). These are used for distributions only 
                when liquid assets are exhausted or when RMDs are required.
              </p>
            </div>
            <div>
              <strong>RMD-Qualified</strong>
              <p className="text-muted-foreground">
                Retirement accounts subject to Required Minimum Distributions (typically traditional IRAs, 401(k)s). 
                The forecast automatically calculates and applies RMDs starting at age 73 (or your configured RMD age).
              </p>
            </div>
          </div>
        ),
      },
      {
        title: 'Estimated Returns',
        content: (
          <div className="space-y-2">
            <p>
              Set estimated annual return percentages for forecasting:
            </p>
            <ul className="list-disc list-inside space-y-1">
              <li><strong>Investments:</strong> Typically 5-10% annual returns (historical stock market average)</li>
              <li><strong>Real Estate:</strong> Typically 3-5% annual appreciation</li>
              <li><strong>Vehicles:</strong> Typically -10% to -20% annual depreciation</li>
              <li><strong>Retirement Accounts:</strong> Use the same returns as your investment strategy (5-10%)</li>
            </ul>
            <p className="mt-2 text-sm text-muted-foreground">
              <strong>Note:</strong> Estimated returns are used for forecasting only, not guaranteed outcomes. Use 
              conservative estimates for planning purposes.
            </p>
          </div>
        ),
      },
      {
        title: 'Best Practices',
        content: (
          <ul className="list-disc list-inside space-y-1">
            <li><strong>Keep Values Updated:</strong> Update asset values regularly (monthly or quarterly) for accurate net worth tracking</li>
            <li><strong>Use Conservative Estimates:</strong> Use conservative return estimates for forecasting - actual results will vary</li>
            <li><strong>Mark RMD Accounts:</strong> Mark retirement accounts as RMD-qualified if they require Required Minimum Distributions</li>
            <li><strong>Set Liquidity Correctly:</strong> Mark assets as liquid or illiquid based on how easily they can be converted to cash</li>
            <li><strong>Include Major Assets:</strong> Track all significant assets that contribute meaningfully to your net worth</li>
            <li><strong>Review Annually:</strong> Review and update all asset values annually as part of your financial review</li>
          </ul>
        ),
      },
    ],
  },
};


