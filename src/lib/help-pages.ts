/** Every help page. The help search and the new look's search both use this list. */
export const helpPages = [
  // Getting Started
  { title: 'Welcome to Envelope Budgeting', href: '/help/getting-started/welcome', category: 'Getting Started', keywords: ['welcome', 'intro', 'introduction', 'overview'] },
  { title: 'Quick Start Guide', href: '/help/getting-started/quick-start', category: 'Getting Started', keywords: ['quick', 'start', 'begin', 'new', 'first'] },
  { title: 'Core Concepts', href: '/help/getting-started/core-concepts', category: 'Getting Started', keywords: ['concepts', 'basics', 'fundamentals', 'learn', 'understand'] },
  { title: 'Your First Budget', href: '/help/getting-started/first-budget', category: 'Getting Started', keywords: ['first', 'budget', 'setup', 'create', 'new', 'income source', 'pre-tax deductions', 'pretax deductions', 'gross pay', 'take-home pay'] },

  // Features
  { title: 'Dashboard Overview', href: '/help/features/dashboard', category: 'Features', keywords: ['dashboard', 'home', 'overview', 'summary'] },
  { title: 'Accounts & Credit Cards', href: '/help/features/accounts', category: 'Features', keywords: ['accounts', 'credit', 'cards', 'bank', 'balance'] },
  { title: 'Non-Cash Assets', href: '/help/features/non-cash-assets', category: 'Features', keywords: ['assets', 'investments', 'retirement', '401k', 'ira', 'real estate', 'vehicles', 'net worth'] },
  {
    title: 'Envelopes and your monthly plan',
    href: '/help/features/envelopes',
    category: 'Features',
    keywords: [
      'monthly plan', 'monthly budget', 'edit purpose and details', 'yearly target',
      'projected income', 'left to budget', 'over income', 'spending history',
      'overspending', 'underspending', 'suggestions', 'recommendations', 'subtract credits',
      'review changes', 'save changes', 'unsaved edits', 'draft', 'cover a shortfall',
      'cover shortfall', 'overdrawn', 'negative balance', 'adjust balance', 'move money',
      'available to save', 'activity',
    ],
  },
  { title: 'Budget Categories (Classic)', href: '/help/features/categories', category: 'Features', keywords: ['categories', 'envelopes', 'budget', 'organize'] },
  { title: 'Transactions', href: '/help/features/transactions', category: 'Features', keywords: ['transactions', 'spending', 'expenses', 'record'] },
  { title: 'Money Movement', href: '/help/features/money-movement', category: 'Features', keywords: ['money', 'movement', 'allocate', 'assign', 'distribute'] },
  { title: 'Importing Files', href: '/help/features/csv-import', category: 'Features', keywords: ['csv', 'excel', 'pdf', 'quickbooks', 'quicken', 'ofx', 'qfx', 'qif', 'import', 'upload', 'bank', 'download', 'ynab', 'everydollar', 'goodbudget', 'monarch', 'mint', 'switch', 'history'] },
  { title: 'Import Queue', href: '/help/features/import-queue', category: 'Features', keywords: ['import', 'queue', 'review', 'approve', 'batch', 'automatic', 'plaid', 'upload', 'csv'] },
  { title: 'Financial Goals', href: '/help/features/goals', category: 'Features', keywords: ['goals', 'savings', 'targets', 'objectives'] },
  { title: 'Merchants & Auto-Categorization', href: '/help/features/merchants', category: 'Features', keywords: ['merchants', 'auto', 'categorization', 'automatic', 'groups'] },
  { title: 'Loans', href: '/help/features/loans', category: 'Features', keywords: ['loans', 'debt', 'payoff', 'mortgage', 'car'] },
  { title: 'Pending Checks', href: '/help/features/pending-checks', category: 'Features', keywords: ['checks', 'pending', 'outstanding', 'uncleared'] },
  { title: 'Income Buffer', href: '/help/features/income-buffer', category: 'Features', keywords: ['income', 'buffer', 'irregular', 'variable', 'freelance'] },
  { title: 'Retirement Planning', href: '/help/features/retirement-planning', category: 'Features', keywords: ['retirement', 'planning', 'forecast', 'net worth', 'rmd', 'social security', 'distribution'] },
  { title: 'Reports & Analytics', href: '/help/features/reports', category: 'Features', keywords: ['reports', 'analytics', 'charts', 'graphs', 'trends'] },
  { title: 'AI Agents', href: '/help/features/ai-agents', category: 'Features', keywords: ['ai', 'agent', 'claude', 'gemini', 'grok', 'chatgpt', 'mcp', 'connect', 'assistant'] },

  // More Than One Budget
  { title: 'Do I Need a Second Budget?', href: '/help/budgets/second-budget', category: 'More Than One Budget', keywords: ['second', 'two', 'several', 'multiple', 'separate', 'business', 'rental', 'add', 'new'] },
  { title: 'Set Up a Budget for Rentals', href: '/help/budgets/rentals', category: 'More Than One Budget', keywords: ['rental', 'property', 'landlord', 'airbnb', 'tenant', 'deposit', 'business', 'rent', 'pay yourself'] },
  { title: 'Move Accounts', href: '/help/budgets/move-accounts', category: 'More Than One Budget', keywords: ['move', 'transfer', 'account', 'another budget', 'undo', 'second', 'split'] },

  // Tutorials
  { title: 'Setting Up Your First Budget', href: '/help/tutorials/first-budget', category: 'Tutorials', keywords: ['tutorial', 'first', 'budget', 'setup', 'walkthrough'] },
  { title: 'Importing Transactions', href: '/help/tutorials/importing', category: 'Tutorials', keywords: ['tutorial', 'import', 'csv', 'transactions', 'bank'] },
  { title: 'Managing Irregular Income', href: '/help/tutorials/irregular-income', category: 'Tutorials', keywords: ['tutorial', 'irregular', 'income', 'freelance', 'variable'] },

  // Wizards
  { title: 'Budget Setup Wizard', href: '/help/wizards/budget-setup', category: 'Wizards', keywords: ['wizard', 'setup', 'guided', 'interactive'] },
  { title: 'Income Buffer Wizard', href: '/help/wizards/income-buffer', category: 'Wizards', keywords: ['wizard', 'income', 'buffer', 'setup'] },

  // FAQ
  { title: 'General Questions', href: '/help/faq/general', category: 'FAQ', keywords: ['faq', 'general', 'questions', 'common'] },
  { title: 'Getting Started FAQ', href: '/help/faq/getting-started', category: 'FAQ', keywords: ['faq', 'getting', 'started', 'new', 'beginner'] },
  { title: 'Envelope Budgeting FAQ', href: '/help/faq/envelope-budgeting', category: 'FAQ', keywords: ['faq', 'envelope', 'budgeting', 'method'] },
  { title: 'Advanced Features FAQ', href: '/help/faq/advanced', category: 'FAQ', keywords: ['faq', 'advanced', 'features', 'complex'] },
  { title: 'Troubleshooting', href: '/help/faq/troubleshooting', category: 'FAQ', keywords: ['faq', 'troubleshooting', 'problems', 'issues', 'errors'] },

  // Support
  { title: 'Contact Support', href: '/help/support/contact', category: 'Support', keywords: ['contact', 'support', 'help', 'email'] },
  { title: 'Report a Bug', href: '/help/support/report-bug', category: 'Support', keywords: ['bug', 'report', 'issue', 'problem', 'error'] },
  { title: 'Request a Feature', href: '/help/support/feature-request', category: 'Support', keywords: ['feature', 'request', 'suggestion', 'idea'] },
];
