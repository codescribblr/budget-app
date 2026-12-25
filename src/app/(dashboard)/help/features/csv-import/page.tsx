import Link from 'next/link';
import { Breadcrumbs } from '@/components/help/Breadcrumbs';
import { Callout } from '@/components/help/Callout';
import { WasThisHelpful } from '@/components/help/WasThisHelpful';
import { StepList } from '@/components/help/StepList';
import { budgetApps } from '@/lib/import/budget-apps/apps';
import { statementFormats } from '@/lib/import/files/formats';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Upload,
  FileSpreadsheet,
  CheckCircle2,
  AlertCircle,
  Filter,
  Lightbulb,
  Settings,
  Zap,
  Copy,
  Inbox
} from 'lucide-react';

export default function CSVImportFeaturePage() {
  return (
    <div className="space-y-8">
      <Breadcrumbs
        items={[
          { label: 'Help Center', href: '/help' },
          { label: 'Features', href: '/help/features/dashboard' },
          { label: 'Importing Files', href: '/help/features/csv-import' },
        ]}
      />

      {/* Header */}
      <div>
        <h1 className="text-3xl font-bold mb-2">Importing Files</h1>
        <p className="text-lg text-muted-foreground">
          Import transactions from your bank in bulk
        </p>
      </div>

      {/* Introduction */}
      <Card>
        <CardContent className="pt-6">
          <p className="text-base leading-relaxed">
            Instead of typing in every transaction, you can upload a file from your bank. You check what
            we read before it’s saved, then review and categorize it before it goes into your budget. See the{' '}
            <Link href="/help/features/import-queue" className="text-primary hover:underline">Import Queue</Link> guide
            for details on reviewing batches.
          </p>
        </CardContent>
      </Card>

      {/* How to Import Transactions */}
      <Card>
        <CardHeader>
          <div className="flex items-start gap-4">
            <div className="p-2 bg-primary/10 rounded-lg">
              <Upload className="h-6 w-6 text-primary" />
            </div>
            <div className="flex-1">
              <CardTitle className="text-xl mb-2">How to Import Transactions</CardTitle>
              <CardDescription className="text-base">
                Follow these steps to import your bank transactions
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <StepList
            steps={[
              {
                title: 'Export from your bank',
                content: (
                  <>
                    Log in to your bank’s website and look for “Download” or “Export” near your
                    transaction history. If you’re offered a choice, pick QuickBooks or Quicken first, then
                    CSV, then a PDF statement.
                  </>
                ),
              },
              {
                title: 'Go to the Import page',
                content: (
                  <>
                    Navigate to <Link href="/imports" className="text-primary hover:underline">Import</Link> in
                    the sidebar
                  </>
                ),
              },
              {
                title: 'Upload your files',
                content: 'Click “Choose files” and pick what you downloaded. You can add several at once.',
              },
              {
                title: 'Check what we read',
                content: (
                  <>
                    Choose the account, then look over anything we flagged. If we can’t tell which column is
                    which, we’ll ask you to match them. You can save your choices for next time.
                  </>
                ),
              },
              {
                title: 'Review and categorize',
                content: (
                  <>
                    Transactions appear in the queued imports list below the upload area. Click Review on a batch to
                    categorize transactions and exclude any you don't want to import (like transfers or duplicates)
                  </>
                ),
              },
              {
                title: 'Approve and import',
                content: (
                  <>
                    Once reviewed, click &quot;Import Transactions&quot; to add them to your budget
                  </>
                ),
              },
            ]}
          />
        </CardContent>
      </Card>

      {/* Other budgeting apps */}
      <Card>
        <CardHeader>
          <div className="flex items-start gap-4">
            <div className="p-2 bg-primary/10 rounded-lg">
              <Copy className="h-6 w-6 text-primary" />
            </div>
            <div className="flex-1">
              <CardTitle className="text-xl mb-2">Moving From Another Budgeting App</CardTitle>
              <CardDescription className="text-base">
                Bring your past transactions with their categories
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4 text-sm text-muted-foreground">
          <p>
            If your budget is new, choose “I already have a budget” during setup. We’ll suggest envelopes based on
            what you planned and what you really spent. If you’re already set up, use{' '}
            <Link href="/new/imports/history" className="text-primary hover:underline">Bring over your history</Link>.
            Past transactions show in your reports and never change an envelope or an account balance. You can undo an import at any time.
          </p>
          <ul className="space-y-2">
            {budgetApps.filter((app) => app.id !== 'other').map((app) => (
              <li key={app.id}>
                <strong className="text-foreground">{app.name}:</strong> {app.brings}.{app.missing.length > 0 && <> Not in its file: {app.missing.map((item) => item[0].toLowerCase() + item.slice(1)).join(', ')}.</>}
              </li>
            ))}
          </ul>
          <p>Using something else? Add its CSV or Excel file, and we’ll ask you which column is which.</p>
        </CardContent>
      </Card>

      {/* Supported files */}
      <Card>
        <CardHeader>
          <div className="flex items-start gap-4">
            <div className="p-2 bg-primary/10 rounded-lg">
              <FileSpreadsheet className="h-6 w-6 text-primary" />
            </div>
            <div className="flex-1">
              <CardTitle className="text-xl mb-2">Files You Can Import</CardTitle>
              <CardDescription className="text-base">
                Up to 15 MB each
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <ul className="space-y-2 text-sm text-muted-foreground">
            {statementFormats.map((format) => (
              <li key={format.id} className="flex items-start gap-2">
                <div className="h-1.5 w-1.5 rounded-full bg-primary mt-1.5 flex-shrink-0" />
                <span><strong>{format.title}</strong> ({format.files}): {format.help}</span>
              </li>
            ))}
          </ul>
          <Callout type="info" title="Files we can’t read">
            Photos, scanned statements, PDFs locked with a password, and full QuickBooks or Quicken company
            files (QBW, QDF) won’t work. Download the transactions from your bank instead.
          </Callout>
        </CardContent>
      </Card>

      {/* Bad rows */}
      <Card>
        <CardHeader>
          <div className="flex items-start gap-4">
            <div className="p-2 bg-primary/10 rounded-lg">
              <AlertCircle className="h-6 w-6 text-primary" />
            </div>
            <div className="flex-1">
              <CardTitle className="text-xl mb-2">When Part of a File Is Wrong</CardTitle>
              <CardDescription className="text-base">
                Nothing is dropped without telling you
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <ul className="space-y-2 text-sm text-muted-foreground">
            <li className="flex items-start gap-2">
              <div className="h-1.5 w-1.5 rounded-full bg-primary mt-1.5 flex-shrink-0" />
              <span><strong>Needs your help:</strong> we couldn’t read the date or amount. You’ll see the original row and can fill in what’s missing, or leave it out.</span>
            </li>
            <li className="flex items-start gap-2">
              <div className="h-1.5 w-1.5 rounded-full bg-primary mt-1.5 flex-shrink-0" />
              <span><strong>Please check:</strong> something looked off and we worked it out from the rest of the file, such as an amount from the running balance.</span>
            </li>
            <li className="flex items-start gap-2">
              <div className="h-1.5 w-1.5 rounded-full bg-primary mt-1.5 flex-shrink-0" />
              <span><strong>Left out on purpose:</strong> totals, opening balances and pending transactions, with the reason for each.</span>
            </li>
          </ul>
        </CardContent>
      </Card>

      {/* Column Mapping */}
      <div className="space-y-6">
        <h2 className="text-2xl font-bold">Column Mapping</h2>

        <Card>
          <CardHeader>
            <div className="flex items-start gap-4">
              <div className="p-2 bg-primary/10 rounded-lg">
                <Settings className="h-6 w-6 text-primary" />
              </div>
              <div className="flex-1">
                <CardTitle className="text-xl mb-2">Mapping Your Columns</CardTitle>
                <CardDescription className="text-base">
                  Tell the app which columns correspond to which fields
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Most files don’t need this. When we can’t tell which column is which, you’ll see a screen where
              you match them, with a preview of the result. To change it later, open the import and choose Re-map Fields.
            </p>

            <div className="space-y-4">
              <div>
                <p className="text-sm font-medium mb-2">Required Mappings</p>
                <ul className="space-y-2 text-sm text-muted-foreground">
                  <li className="flex items-start gap-2">
                    <div className="h-1.5 w-1.5 rounded-full bg-primary mt-1.5 flex-shrink-0" />
                    <span><strong>Date:</strong> When the transaction occurred</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <div className="h-1.5 w-1.5 rounded-full bg-primary mt-1.5 flex-shrink-0" />
                    <span><strong>Description:</strong> What the transaction was for</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <div className="h-1.5 w-1.5 rounded-full bg-primary mt-1.5 flex-shrink-0" />
                    <span><strong>Amount:</strong> How much, in one column or in separate money-in and money-out columns</span>
                  </li>
                </ul>
              </div>
            </div>

            <Callout type="tip" title="Save as template">
              Once you've mapped the columns, you can save it as a template. Next time you import
              from the same bank, the app will automatically use the same mapping!
            </Callout>
          </CardContent>
        </Card>
      </div>

      {/* Auto-Categorization */}
      <Card>
        <CardHeader>
          <div className="flex items-start gap-4">
            <div className="p-2 bg-primary/10 rounded-lg">
              <Zap className="h-6 w-6 text-primary" />
            </div>
            <div className="flex-1">
              <CardTitle className="text-xl mb-2">Auto-Categorization During Import</CardTitle>
              <CardDescription className="text-base">
                The app automatically categorizes transactions when possible
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-sm text-muted-foreground">The app suggests categories using your previous transactions and import details.</p>
          <ul className="space-y-2 text-sm text-muted-foreground">
            <li className="flex items-start gap-2">
              <div className="h-1.5 w-1.5 rounded-full bg-primary mt-1.5 flex-shrink-0" />
              <span>For each merchant, the app first checks your transactions from the past year on the same bank account or card.</span>
            </li>
            <li className="flex items-start gap-2">
              <div className="h-1.5 w-1.5 rounded-full bg-primary mt-1.5 flex-shrink-0" />
              <span>If there’s no usable match, the app can still suggest a category using merchant rules and keywords.</span>
            </li>
            <li className="flex items-start gap-2">
              <div className="h-1.5 w-1.5 rounded-full bg-primary mt-1.5 flex-shrink-0" />
              <span><strong>Category column:</strong> If your file has a category column and it matches one of your categories, it will be used</span>
            </li>
          </ul>
        </CardContent>
      </Card>

      {/* Import Queue */}
      <Card>
        <CardHeader>
          <div className="flex items-start gap-4">
            <div className="p-2 bg-primary/10 rounded-lg">
              <Inbox className="h-6 w-6 text-primary" />
            </div>
            <div className="flex-1">
              <CardTitle className="text-xl mb-2">Import Queue Review</CardTitle>
              <CardDescription className="text-base">
                Transactions are queued for review before importing
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">
            After you upload a file, its transactions appear in the queued imports list on the{' '}
            <Link href="/imports" className="text-primary hover:underline">Import page</Link>.
            This allows you to review and categorize transactions before they're added to your budget.
          </p>
          <div className="space-y-3">
            <div className="flex items-start gap-3 p-3 bg-muted/50 rounded-lg">
              <div className="font-medium text-sm min-w-[180px]">Review in Queue</div>
              <div className="text-sm text-muted-foreground">
                On the Import page, find your batch in the queued imports list below the upload area
              </div>
            </div>
            <div className="flex items-start gap-3 p-3 bg-muted/50 rounded-lg">
              <div className="font-medium text-sm min-w-[180px]">Categorize Transactions</div>
              <div className="text-sm text-muted-foreground">
                Assign categories to each transaction. Uncategorized transactions are excluded from import by default.
              </div>
            </div>
            <div className="flex items-start gap-3 p-3 bg-muted/50 rounded-lg">
              <div className="font-medium text-sm min-w-[180px]">Handle Duplicates</div>
              <div className="text-sm text-muted-foreground">
                Review and exclude duplicate transactions that already exist in your budget
              </div>
            </div>
            <div className="flex items-start gap-3 p-3 bg-muted/50 rounded-lg">
              <div className="font-medium text-sm min-w-[180px]">Approve and Import</div>
              <div className="text-sm text-muted-foreground">
                Once all transactions are categorized, approve the batch to import them into your budget
              </div>
            </div>
          </div>
          <Callout type="info" title="Learn More">
            For detailed information about using the Import Queue, see{' '}
            <Link href="/help/features/import-queue" className="text-primary hover:underline">Import Queue</Link>.
          </Callout>
        </CardContent>
      </Card>

      {/* Handling Uncategorized Transactions */}
      <Card>
        <CardHeader>
          <div className="flex items-start gap-4">
            <div className="p-2 bg-primary/10 rounded-lg">
              <Filter className="h-6 w-6 text-primary" />
            </div>
            <div className="flex-1">
              <CardTitle className="text-xl mb-2">Handling Uncategorized Transactions</CardTitle>
              <CardDescription className="text-base">
                What to do with transactions that can't be auto-categorized
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">
            Transactions that can't be auto-categorized will be marked as "Uncategorized" in the{' '}
            <Link href="/help/features/import-queue" className="text-primary hover:underline">Import Queue</Link>.
            These transactions are excluded from import by default until you assign them a category.
          </p>
          <Callout type="warning" title="Uncategorized transactions">
            Uncategorized transactions won't be imported and won't affect your budget. Make sure to categorize
            them in the Import Queue before approving the batch if you want them included.
          </Callout>
        </CardContent>
      </Card>

      {/* Duplicate Detection */}
      <Card>
        <CardHeader>
          <div className="flex items-start gap-4">
            <div className="p-2 bg-primary/10 rounded-lg">
              <Copy className="h-6 w-6 text-primary" />
            </div>
            <div className="flex-1">
              <CardTitle className="text-xl mb-2">Duplicate Detection</CardTitle>
              <CardDescription className="text-base">
                Avoid importing the same transaction twice
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">The app automatically detects potential duplicates by comparing:</p>
          <ul className="space-y-2 text-sm text-muted-foreground">
            <li className="flex items-start gap-2">
              <div className="h-1.5 w-1.5 rounded-full bg-primary mt-1.5 flex-shrink-0" />
              <span>Date (within 2 days)</span>
            </li>
            <li className="flex items-start gap-2">
              <div className="h-1.5 w-1.5 rounded-full bg-primary mt-1.5 flex-shrink-0" />
              <span>Amount (exact match)</span>
            </li>
            <li className="flex items-start gap-2">
              <div className="h-1.5 w-1.5 rounded-full bg-primary mt-1.5 flex-shrink-0" />
              <span>Description (similar)</span>
            </li>
          </ul>
          <p className="text-sm text-muted-foreground">Potential duplicates are highlighted in yellow. You can:</p>
          <div className="grid gap-2">
            <div className="flex items-start gap-3 p-3 bg-muted/50 rounded-lg">
              <div className="font-medium text-sm min-w-[120px]">Exclude</div>
              <div className="text-sm text-muted-foreground">Don't import this transaction</div>
            </div>
            <div className="flex items-start gap-3 p-3 bg-muted/50 rounded-lg">
              <div className="font-medium text-sm min-w-[120px]">Import anyway</div>
              <div className="text-sm text-muted-foreground">It's not actually a duplicate</div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Import Templates */}
      <div className="space-y-6">
        <h2 className="text-2xl font-bold">Import Templates</h2>

        <Card>
          <CardHeader>
            <div className="flex items-start gap-4">
              <div className="p-2 bg-primary/10 rounded-lg">
                <Settings className="h-6 w-6 text-primary" />
              </div>
              <div className="flex-1">
                <CardTitle className="text-xl mb-2">Save Time with Templates</CardTitle>
                <CardDescription className="text-base">
                  Reuse column mappings for regular imports
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Import templates save your column mappings for reuse. This is especially useful if you
              import from the same bank regularly.
            </p>

            <div className="grid md:grid-cols-2 gap-4">
              <div className="space-y-3">
                <p className="text-sm font-medium">Creating a Template</p>
                <StepList
                  steps={[
                    { title: 'Upload CSV', content: 'Upload a CSV file' },
                    { title: 'Map columns', content: 'Map the columns' },
                    { title: 'Save template', content: 'Click "Save as Template"' },
                    { title: 'Name it', content: 'Give it a name (e.g., "Chase Checking")' },
                  ]}
                />
              </div>

              <div className="space-y-3">
                <p className="text-sm font-medium">Using a Template</p>
                <StepList
                  steps={[
                    { title: 'Upload CSV', content: 'Upload a CSV file' },
                    { title: 'Select template', content: 'Select a template from the dropdown' },
                    { title: 'Auto-mapped', content: 'The columns will be automatically mapped' },
                    { title: 'Import', content: 'Proceed with the import' },
                  ]}
                />
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Tips Section */}
      <Card>
        <CardHeader>
          <div className="flex items-start gap-4">
            <div className="p-2 bg-primary/10 rounded-lg">
              <Lightbulb className="h-6 w-6 text-primary" />
            </div>
            <div className="flex-1">
              <CardTitle className="text-xl">Tips for Successful Imports</CardTitle>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <ul className="space-y-3">
            <li className="flex items-start gap-3">
              <div className="h-6 w-6 rounded-full bg-primary/10 flex items-center justify-center flex-shrink-0 mt-0.5">
                <span className="text-xs font-bold text-primary">1</span>
              </div>
              <p className="text-sm text-muted-foreground pt-0.5">
                Import regularly (weekly or monthly) to keep your budget up to date
              </p>
            </li>
            <li className="flex items-start gap-3">
              <div className="h-6 w-6 rounded-full bg-primary/10 flex items-center justify-center flex-shrink-0 mt-0.5">
                <span className="text-xs font-bold text-primary">2</span>
              </div>
              <p className="text-sm text-muted-foreground pt-0.5">
                Set up merchant groups before importing to maximize auto-categorization
              </p>
            </li>
            <li className="flex items-start gap-3">
              <div className="h-6 w-6 rounded-full bg-primary/10 flex items-center justify-center flex-shrink-0 mt-0.5">
                <span className="text-xs font-bold text-primary">3</span>
              </div>
              <p className="text-sm text-muted-foreground pt-0.5">
                Save templates for each bank account you import from
              </p>
            </li>
            <li className="flex items-start gap-3">
              <div className="h-6 w-6 rounded-full bg-primary/10 flex items-center justify-center flex-shrink-0 mt-0.5">
                <span className="text-xs font-bold text-primary">4</span>
              </div>
              <p className="text-sm text-muted-foreground pt-0.5">
                Review the preview carefully before importing
              </p>
            </li>
            <li className="flex items-start gap-3">
              <div className="h-6 w-6 rounded-full bg-primary/10 flex items-center justify-center flex-shrink-0 mt-0.5">
                <span className="text-xs font-bold text-primary">5</span>
              </div>
              <p className="text-sm text-muted-foreground pt-0.5">
                Start with a small date range (1 month) for your first import
              </p>
            </li>
            <li className="flex items-start gap-3">
              <div className="h-6 w-6 rounded-full bg-primary/10 flex items-center justify-center flex-shrink-0 mt-0.5">
                <span className="text-xs font-bold text-primary">6</span>
              </div>
              <p className="text-sm text-muted-foreground pt-0.5">
                Review transactions in the <Link href="/help/features/import-queue" className="text-primary hover:underline">Import Queue</Link> before importing
              </p>
            </li>
            <li className="flex items-start gap-3">
              <div className="h-6 w-6 rounded-full bg-primary/10 flex items-center justify-center flex-shrink-0 mt-0.5">
                <span className="text-xs font-bold text-primary">7</span>
              </div>
              <p className="text-sm text-muted-foreground pt-0.5">
                Check for duplicates in the Import Queue - they're automatically detected and highlighted
              </p>
            </li>
          </ul>
        </CardContent>
      </Card>

      {/* Common Issues */}
      <Card>
        <CardHeader>
          <div className="flex items-start gap-4">
            <div className="p-2 bg-primary/10 rounded-lg">
              <AlertCircle className="h-6 w-6 text-primary" />
            </div>
            <div className="flex-1">
              <CardTitle className="text-xl">Common Issues and Solutions</CardTitle>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-3">
            <div className="p-4 bg-muted/50 rounded-lg border">
              <p className="text-sm font-medium mb-2">"Invalid CSV format" error</p>
              <p className="text-sm text-muted-foreground">
                Make sure your file is a valid CSV with headers in the first row. Try opening it in
                Excel or Google Sheets to verify the format.
              </p>
            </div>

            <div className="p-4 bg-muted/50 rounded-lg border">
              <p className="text-sm font-medium mb-2">"Missing required columns" error</p>
              <p className="text-sm text-muted-foreground">
                Your CSV must have Date, Description, and Amount columns. Check that these exist and
                are properly mapped.
              </p>
            </div>

            <div className="p-4 bg-muted/50 rounded-lg border">
              <p className="text-sm font-medium mb-2">Dates not parsing correctly</p>
              <p className="text-sm text-muted-foreground">
                Dates should be in MM/DD/YYYY or YYYY-MM-DD format. If your bank uses a different
                format, you may need to reformat the dates in Excel before importing.
              </p>
            </div>

            <div className="p-4 bg-muted/50 rounded-lg border">
              <p className="text-sm font-medium mb-2">Too many uncategorized transactions</p>
              <p className="text-sm text-muted-foreground">
                Set up merchant groups for your common merchants, then re-import. The app will
                auto-categorize based on the merchant groups.
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

      <WasThisHelpful articlePath="/help/features/csv-import" />
    </div>
  );
}


