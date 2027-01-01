'use client';
import { freshFetch as fetch } from "@/lib/view-freshness";
import { useImportPaths } from './use-import-paths';

import { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { TriangleAlert } from 'lucide-react';
import { findApp } from '@/lib/import/budget-apps/apps';
import { holdOldFiles } from '@/lib/import/budget-apps/history';
import { acceptedFiles, statementFormats } from '@/lib/import/files/formats';
import { clearHandoff, handOff } from '@/lib/import/handoff';
import type { RowFixes } from '@/lib/import/issues';
import { inOtherBudget, matchAccount, type Elsewhere } from '@/lib/import/match-account';
import { readPdfOnServer } from '@/lib/import/read-pdf';
import { readableDate } from '@/lib/import/read-rows';
import { correctStatement, openStatement, readStatement, signExample, type StatementReading, type StatementSource } from '@/lib/import/statement';
import type { Direction } from '@/lib/import/direction';
import type { CSVImportTemplate } from '@/lib/mapping-templates';
import type { ParsedTransaction } from '@/lib/import-types';
import { openBudget } from '@/lib/open-budget';
import type { KnownRecord, OtherRecords } from '@/lib/same-account';
import type { Account, CreditCard } from '@/lib/types';
import { formatCurrency } from '@/lib/utils';
import { toast } from 'sonner';
import RowIssues, { importCount } from './RowIssues';

export type UploadResult = 'partial' | 'single' | 'multiple';

interface FileUploadProps {
  onFileUploaded: (transactions: ParsedTransaction[], fileName: string) => void;
  disabled?: boolean;
  /** Access is still being checked, so "read-only" would be a guess. */
  checkingAccess?: boolean;
  compact?: boolean;
  onBatchQueued?: (result: UploadResult) => void;
  active?: boolean;
  onFilesDropped?: () => void;
}

/** One account from an uploaded file, with everything the person has told us about it. */
interface Item {
  source: StatementSource;
  /** "none", "account-3" or "card-7". */
  target: string;
  template: CSVImportTemplate | null;
  positive: Direction | null;
  fixes: RowFixes;
  /** What it could be for in another of their budgets. */
  other: Elsewhere | null;
}
const targetIds = (target: string) => ({
  accountId: target.startsWith('account-') ? Number(target.slice(8)) : null,
  cardId: target.startsWith('card-') ? Number(target.slice(5)) : null,
});
const readItem = (item: Item) => readStatement(item.source, {
  kind: item.target.startsWith('card-') ? 'card' : item.target.startsWith('account-') ? 'bank' : null, template: item.template, positive: item.positive,
});
const list = (response: Response) => response.ok ? response.json().then((data) => Array.isArray(data) ? data : []) : [];

export default function FileUpload({
  disabled = false,
  checkingAccess = false,
  compact = false,
  onBatchQueued,
  active = true,
  onFilesDropped,
}: FileUploadProps) {
  const router = useRouter();
  const { importPath } = useImportPaths();
  const [working, setWorking] = useState<string | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [isHistorical, setIsHistorical] = useState(false);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [creditCards, setCreditCards] = useState<CreditCard[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [checking, setChecking] = useState(0);
  /** A budgeting app's export can bring its categories along, which the regular import can't. */
  const [oldBudget, setOldBudget] = useState<{ files: File[]; app: string; zip: boolean } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dragCounterRef = useRef(0);
  const busyRef = useRef(false);
  const early = useRef<File[] | null>(null);
  const choices = useRef<Promise<[Account[], CreditCard[], OtherRecords | null]> | null>(null);

  const readings = useMemo(() => items.map(readItem), [items]);

  const loadChoices = useCallback(() => {
    choices.current ??= Promise.all([
      fetch('/api/accounts').then(list).catch(() => []), fetch('/api/credit-cards').then(list).catch(() => []), fetch('/api/budget-accounts/other-records').then((response): Promise<OtherRecords> | null => response.ok ? response.json() : null).catch(() => null),
    ]).then(([bank, cards, others]) => { setAccounts(bank); setCreditCards(cards); return [bank, cards, others]; });
    return choices.current;
  }, []);
  useEffect(() => { void loadChoices(); }, [loadChoices]);

  /** Saved column choices belong to a layout and an account, so they are looked up for each choice. */
  const withTemplate = useCallback(async (item: Item): Promise<Item> => {
    if (item.source.labeled) return item;
    const { accountId, cardId } = targetIds(item.target);
    try {
      const { loadTemplate } = await import('@/lib/mapping-templates');
      const template = await loadTemplate(readStatement(item.source).analysis.fingerprint, accountId, cardId);
      return { ...item, template: template?.id ? template : null };
    } catch (error) {
      console.warn('Failed to check for a saved template:', error);
      return { ...item, template: null };
    }
  }, []);

  const handleFiles = useCallback(async (files: File[], plain = false) => {
    // Dropping a second file while one is open or being read would mix the two up.
    if (!files.length || busyRef.current) return;
    if (checkingAccess) {
      // Hold on to it. It is read as soon as we know they can import.
      early.current = files; setErrors([]); setWorking(`Reading ${files[0].name}…`);
      return;
    }
    if (disabled) {
      setErrors(['You can only view this budget. Only budget owners and editors can import transactions.']);
      return;
    }
    busyRef.current = true;
    setErrors([]); setSaveError(null); setIsHistorical(false); setOldBudget(null);
    if (!plain && files.every((file) => /\.(?:zip|csv|tsv|txt|xlsx?|qif)$/i.test(file.name))) {
      setWorking(`Reading ${files[0].name}…`);
      try {
        const { isBudgetExport, openOldBudget } = await import('@/lib/import/budget-apps/tables'), opened = await openOldBudget(files);
        if (isBudgetExport(opened)) {
          setOldBudget({ files, app: findApp(opened.app)!.name, zip: files.some((file) => /\.zip$/i.test(file.name)) });
          setWorking(null); busyRef.current = false;
          return;
        }
      } catch { /* Not a budget export. The regular reader explains any problem. */ }
    }
    const found: Item[] = [], problems: string[] = [];
    const [bank, cards, others] = await loadChoices();
    for (const file of files) {
      setWorking(`Reading ${file.name}…`);
      try {
        for (const source of await openStatement(file, readPdfOnServer)) {
          const other = inOtherBudget(source, bank, cards, others);
          found.push(await withTemplate({ source, target: other ? 'none' : matchAccount(source, bank, cards), template: null, positive: null, fixes: {}, other }));
        }
      } catch (error) {
        console.error('Error reading file:', error);
        const message = error instanceof Error ? error.message : 'We couldn’t read that file.';
        problems.push(files.length > 1 ? `${file.name}: ${message}` : message);
      }
    }
    setWorking(null); setErrors(problems); setItems(found);
    busyRef.current = found.length > 0;
  }, [disabled, checkingAccess, loadChoices, withTemplate]);

  useEffect(() => {
    if (checkingAccess || !early.current) return;
    const files = early.current; early.current = null; setWorking(null);
    void handleFiles(files);
  }, [checkingAccess, handleFiles]);

  const change = (index: number, patch: Partial<Item>) => setItems((current) => current.map((item, at) => at === index ? { ...item, ...patch } : item));
  const chooseTarget = async (index: number, target: string) => {
    // A different account can change which way amounts go, so earlier answers no longer apply.
    const next = { ...items[index], target, template: null, positive: null, fixes: {} };
    change(index, next);
    if (next.source.labeled) return;
    setChecking((count) => count + 1);
    const { template } = await withTemplate(next);
    setItems((current) => current.map((item, at) => at === index && item.target === target ? { ...item, template } : item));
    setChecking((count) => count - 1);
  };
  const close = () => { busyRef.current = false; setItems([]); setSaveError(null); };

  const matchColumns = (item: Item, reading: StatementReading) => {
    const { accountId, cardId } = targetIds(item.target);
    if (reading.templateFailed) toast.info("The saved template couldn't read this file. Please review the column mapping.", { id: 'csv-template-mapping' });
    handOff({ rows: item.source.rows, analysis: reading.analysis, fileName: item.source.fileName, accountId, cardId, historical: isHistorical });
    router.push(importPath('/map-columns'));
  };

  const save = async (item: Item, reading: StatementReading, several: boolean): Promise<string> => {
    const { accountId, cardId } = targetIds(item.target), { rows, accepted, transactions } = correctStatement(item.source, reading, item.fixes);
    const { generateAutomaticMappingName } = await import('@/lib/mapping-name-generator');
    const response = await fetch('/api/import/queue-manual', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        transactions,
        fileName: several && item.source.label ? `${item.source.fileName} (${item.source.label})` : item.source.fileName,
        isPdf: item.source.format === 'pdf',
        targetAccountId: accountId,
        targetCreditCardId: cardId,
        isHistorical,
        csvData: rows,
        // Rows the person confirmed stay confirmed if they change the mapping later.
        csvAnalysis: { ...reading.analysis, acceptedRows: accepted },
        csvFingerprint: reading.analysis.fingerprint,
        csvMappingTemplateId: reading.template?.id,
        csvMappingName: reading.template ? reading.template.templateName || 'Saved Template' : generateAutomaticMappingName(reading.analysis, item.source.fileName),
      }),
    });
    const reply = await response.json().catch(() => null);
    if (!response.ok) throw new Error(reply?.error || 'Failed to save import');
    if (!reply?.batchId) throw new Error('The import was saved without a batch ID. Return to imports to find it.');
    return reply.batchId;
  };

  const importAll = async () => {
    if (items.length === 1 && !readings[0].ready) return matchColumns(items[0], readings[0]);
    setSaveError(null);
    clearHandoff();
    const several = items.length > 1;
    let remaining = items, saved = 0, last = '';
    try {
      for (const item of items) {
        const reading = readItem(item);
        if (!reading.ready || !importCount(reading.transactions.length, reading.issues, item.fixes)) continue;
        setWorking(several ? `Saving ${item.source.label ?? item.source.fileName}…` : 'Saving your transactions…');
        last = await save(item, reading, several);
        saved++;
        // Saved ones leave the list, so trying again after a failure never imports them twice.
        remaining = remaining.filter((other) => other !== item);
      }
    } catch (error) {
      console.error('Error saving import:', error);
      if (saved) { setItems(remaining); onBatchQueued?.('partial'); }
      setSaveError(`${error instanceof Error ? error.message : 'We couldn’t save this import.'}${saved ? ` ${saved} already saved.` : ''}`);
      setWorking(null);
      return;
    }
    if (saved === 1 && !several) {
      onBatchQueued?.('single');
      sessionStorage.setItem('queuedBatchId', last);
      router.push(importPath(`/${encodeURIComponent(last)}`));
      return;
    }
    setWorking(null); close();
    onBatchQueued?.('multiple');
    toast.success(`${saved} ${saved === 1 ? 'import is' : 'imports are'} ready to review.`);
  };

  // Drag and drop handlers
  useEffect(() => {
    const stop = (e: DragEvent) => { e.preventDefault(); e.stopPropagation(); };
    const handleDragEnter = (e: DragEvent) => {
      stop(e);
      dragCounterRef.current++;
      if (e.dataTransfer?.items && e.dataTransfer.items.length > 0) setIsDragging(true);
    };
    const handleDragLeave = (e: DragEvent) => {
      stop(e);
      dragCounterRef.current--;
      if (dragCounterRef.current === 0) setIsDragging(false);
    };
    const handleDrop = (e: DragEvent) => {
      stop(e);
      setIsDragging(false);
      dragCounterRef.current = 0;
      const files = [...(e.dataTransfer?.files ?? [])];
      if (files.length) onFilesDropped?.();
      void handleFiles(files);
    };
    document.addEventListener('dragenter', handleDragEnter);
    document.addEventListener('dragleave', handleDragLeave);
    document.addEventListener('dragover', stop);
    document.addEventListener('drop', handleDrop);
    return () => {
      document.removeEventListener('dragenter', handleDragEnter);
      document.removeEventListener('dragleave', handleDragLeave);
      document.removeEventListener('dragover', stop);
      document.removeEventListener('drop', handleDrop);
    };
  }, [handleFiles, onFilesDropped]);

  const several = items.length > 1;
  const counts = items.map((item, index) => readings[index].ready ? importCount(readings[index].transactions.length, readings[index].issues, item.fixes) : 0);
  const total = counts.reduce((sum, count) => sum + count, 0);
  const unanswered = readings.some((reading) => reading.ready && !reading.signsSure);
  const mustMatch = items.length === 1 && !readings[0].ready;
  const busy = !!working;

  return (
    <div className="space-y-4">
      <input
        ref={fileInputRef}
        type="file"
        accept={`${acceptedFiles},.zip`}
        multiple
        aria-label="Choose transaction files"
        onChange={(event) => { void handleFiles([...(event.target.files ?? [])]); event.target.value = ''; }}
        disabled={disabled || busy}
        className="hidden"
      />

      <Dialog open={active && items.length > 0} onOpenChange={(open) => { if (!open && !busy) close(); }}>
        <DialogContent className="nl-file-review grid max-h-[90dvh] grid-rows-[auto_minmax(0,1fr)_auto] sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{mustMatch ? 'Choose the account' : 'Check your import'}</DialogTitle>
            <DialogDescription>
              {mustMatch ? 'Next, you’ll tell us which column is which. We couldn’t work that out from this file.' : 'Make sure this looks right. Nothing changes in your budget until you review the transactions.'}
            </DialogDescription>
          </DialogHeader>
          <div className="-mx-1 min-h-0 space-y-6 overflow-y-auto px-1 py-1">
            {items.map((item, index) => (
              <ItemReview key={item.source.key} item={item} reading={readings[index]} count={counts[index]} several={several} disabled={busy} accounts={accounts} creditCards={creditCards}
                onTarget={(target) => void chooseTarget(index, target)} onPositive={(positive) => change(index, { positive, fixes: {} })} onFixes={(fixes) => change(index, { fixes })}
                onOther={({ id, name }) => void openBudget({ accountId: id, accountName: name }, importPath()).catch((error) => toast.error(error.message))} />
            ))}
            <div className="flex items-start gap-3">
              <Checkbox
                id="upload-historical"
                checked={isHistorical}
                disabled={busy}
                onCheckedChange={(checked) => setIsHistorical(checked === true)}
                aria-describedby="upload-historical-help"
              />
              <div>
                <Label htmlFor="upload-historical">Historical transactions</Label>
                <p id="upload-historical-help" className="text-xs text-muted-foreground mt-1">
                  Include in reports without changing current envelope balances.
                </p>
              </div>
            </div>
            {saveError && <Problem>{saveError}</Problem>}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={close} disabled={busy}>Cancel</Button>
            <Button onClick={() => void importAll()} disabled={busy || checking > 0 || (!mustMatch && (!total || unanswered))} aria-busy={busy}>
              {busy ? 'Saving…' : checking ? 'Checking…' : mustMatch ? 'Match columns' : `Continue with ${total} ${total === 1 ? 'transaction' : 'transactions'}`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <div
        data-slot="import-dropzone"
        data-dragging={isDragging && !disabled}
        data-disabled={disabled}
        className={`border-2 border-dashed rounded-lg text-center transition-all motion-reduce:transition-none ${
          compact ? 'p-4' : 'p-8'
        } ${
          isDragging && !disabled
            ? 'border-primary bg-primary/5 scale-[1.02] shadow-lg'
            : disabled
              ? 'border-gray-200 dark:border-gray-800 opacity-50'
              : 'border-gray-300 dark:border-gray-700'
        }`}
      >
        <div className={compact ? 'space-y-2' : 'space-y-4'}>
          {!compact && (
            <div className="text-4xl" aria-hidden>{isDragging && !disabled ? '📥' : '📄'}</div>
          )}
          <div className={compact ? 'flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3' : ''}>
            <div className={compact ? 'text-left' : ''}>
              <p className={compact ? 'text-sm font-medium' : 'text-lg font-medium'}>
                {isDragging && !disabled ? 'Drop your files here' : 'Upload a file from your bank'}
              </p>
              <p className={`text-muted-foreground ${compact ? 'text-xs mt-0.5' : 'text-sm mt-1'}`}>
                {disabled && !checkingAccess
                  ? 'Read-only users cannot import transactions'
                  : isDragging
                    ? 'Release to upload'
                    : 'CSV, Excel, PDF, QuickBooks or Quicken. You can add several at once.'}
              </p>
            </div>
            <Button
              onClick={() => fileInputRef.current?.click()}
              disabled={busy || disabled}
              size={compact ? 'sm' : 'default'}
              className={compact ? 'shrink-0' : ''}
            >
              {busy && !items.length ? 'Reading…' : 'Choose files'}
            </Button>
          </div>
        </div>
      </div>
      <p className="sr-only" role="status">{working}</p>

      {oldBudget && (
        <div role="status" className="space-y-3 rounded-md border p-4 text-sm">
          <p className="font-medium">This looks like it’s from {oldBudget.app}</p>
          <p className="text-muted-foreground">We can bring over its transactions with their categories, split purchases and tags. They’ll show in your reports without changing your envelopes.</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => { holdOldFiles(oldBudget.files); router.push('/new/imports/history'); }}>Bring over my history</Button>
            {!oldBudget.zip && <Button size="sm" variant="outline" onClick={() => void handleFiles(oldBudget.files, true)}>Import as a bank file</Button>}
          </div>
        </div>
      )}

      {errors.map((error) => <Problem key={error}>{error}</Problem>)}

      <details className="text-sm text-muted-foreground">
        <summary className="cursor-pointer font-medium">Which file should I download?</summary>
        <ul className="mt-2 space-y-1 pl-1">
          {statementFormats.map((format) => <li key={format.id}><strong className="font-medium text-foreground">{format.title}</strong> ({format.files}): {format.help}</li>)}
        </ul>
      </details>
    </div>
  );
}

function Problem({ children }: { children: React.ReactNode }) {
  return (
    <div role="alert" className="p-4 bg-red-50 theme-surface-danger dark:bg-red-950 border border-red-200 theme-border-danger dark:border-red-800 rounded-md">
      <p className="text-sm text-red-800 theme-text-danger dark:text-red-200">{children}</p>
    </div>
  );
}
function Warning({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex gap-2 rounded-md border border-yellow-200 bg-yellow-50 p-3 text-sm text-yellow-800 theme-surface-warning theme-border-warning theme-text-warning dark:border-yellow-800 dark:bg-yellow-950 dark:text-yellow-200">
      <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden /><p>{children}</p>
    </div>
  );
}

function ItemReview({ item, reading, count, several, disabled, accounts, creditCards, onTarget, onPositive, onFixes, onOther }: {
  item: Item; reading: StatementReading; count: number; several: boolean; disabled: boolean; accounts: Account[]; creditCards: CreditCard[];
  onTarget: (target: string) => void; onPositive: (positive: Direction) => void; onFixes: (fixes: RowFixes) => void; onOther: (budget: KnownRecord['budget']) => void;
}) {
  const { source, target } = item, id = `import-account-${source.key.replace(/[^a-z0-9]+/gi, '-')}`;
  const dates = reading.transactions.map((row) => row.date).sort(), example = signExample(reading);
  // The example keeps its place while the person switches between the two answers.
  const exampleWay = item.positive ?? null;
  const wrongKind = source.kind && ((source.kind === 'card' && target.startsWith('account-')) || (source.kind === 'bank' && target.startsWith('card-')));
  return (
    <section className={several ? 'space-y-4 rounded-lg border p-4' : 'space-y-4'} aria-label={source.label ?? source.fileName}>
      <div>
        <p className="font-medium break-words">{source.label ?? source.fileName}</p>
        <p className="text-sm text-muted-foreground break-words">
          {source.label && <>{source.fileName} · </>}
          {reading.ready ? <>{count} {count === 1 ? 'transaction' : 'transactions'}{dates.length > 0 && <> · {readableDate(dates[0])}{dates[0] !== dates[dates.length - 1] && <> to {readableDate(dates[dates.length - 1])}</>}</>}</>
            : several ? 'This one needs its columns matched, so upload it by itself afterward.' : `${Math.max(0, source.rows.length - 1)} rows`}
        </p>
      </div>
      {(!several || reading.ready) && (
        <div className="space-y-2">
          <Label htmlFor={id}>Which account is this?</Label>
          <Select value={target} onValueChange={onTarget} disabled={disabled}>
            <SelectTrigger id={id}><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="none">No account (unassigned)</SelectItem>
              {accounts.length > 0 && <div className="px-2 py-1.5 text-xs font-semibold text-muted-foreground">Accounts</div>}
              {accounts.map((account) => <SelectItem key={`account-${account.id}`} value={`account-${account.id}`}>{account.name}</SelectItem>)}
              {creditCards.length > 0 && <div className="px-2 py-1.5 text-xs font-semibold text-muted-foreground">Credit Cards</div>}
              {creditCards.map((card) => <SelectItem key={`card-${card.id}`} value={`card-${card.id}`}>{card.name}</SelectItem>)}
            </SelectContent>
          </Select>
          {item.other && target === 'none' && <OtherBudgets {...item.other} onOpen={onOther} />}
          {wrongKind && <p className="text-xs text-muted-foreground">This file looks like it’s from a {source.kind === 'card' ? 'credit card' : 'bank account'}. Check that you picked the right one.</p>}
        </div>
      )}
      {reading.ready && (item.positive || !reading.signsSure) && example && (
        <fieldset disabled={disabled} className="space-y-2">
          <legend className="text-sm font-medium">Was this money you spent, or money you received?</legend>
          <p className="text-sm text-muted-foreground break-words">{example.description}, {formatCurrency(example.amount)}, on {readableDate(example.date)}</p>
          <div className="flex flex-wrap gap-2">
            {(['out', 'in'] as const).map((way) => {
              const positive = positiveMeaning(reading, example.transaction_type === 'expense' ? 'out' : 'in', way);
              return (
                <label key={way} className="flex min-h-10 cursor-pointer items-center gap-2 rounded-md border px-3 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/10">
                  <input type="radio" name={`${id}-way`} className="accent-[var(--primary)]" checked={exampleWay !== null && exampleWay === positive} onChange={() => onPositive(positive)} />{way === 'out' ? 'I spent it' : 'I received it'}
                </label>
              );
            })}
          </div>
        </fieldset>
      )}
      {reading.ready && reading.warnings.map((warning) => <Warning key={warning}>{warning}</Warning>)}
      {reading.ready && <RowIssues issues={reading.issues} fixes={item.fixes} onChange={onFixes} disabled={disabled} />}
    </section>
  );
}

/** Says that a file is, or could be, for another budget, so its transactions don't end up in this one. */
function OtherBudgets({ sure, records, hidden, onOpen }: Elsewhere & { onOpen: (budget: KnownRecord['budget']) => void }) {
  const budgets = [...new Map(records.map(({ budget }) => [budget.id, budget])).values()];
  const could = budgets.map(({ id, name }) => {
    const [first, ...more] = records.filter(({ budget }) => budget.id === id);
    return `${more.length ? 'an account' : first.name} in ${name}`;
  });
  if (hidden === 'moved') could.push('an account that moved to another budget');
  return (
    <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3 text-sm">
      <p className="min-w-0 flex-1 basis-56 break-words">
        {hidden === 'unknown' ? 'We couldn’t check whether this account is in another budget, so pick it yourself.'
          : sure ? `This looks like ${records[0].name}, which is in ${records[0].budget.name}. Import the file there, so it isn’t counted in both budgets.`
          : `This could be for ${could.join(' or ')}. If it is, ${hidden ? 'don’t import it here' : 'import it there'}. If not, pick its account here.`}
      </p>
      {budgets.length > 0 && <div className="flex flex-wrap gap-2">
        {budgets.map((budget) => <Button key={budget.id} type="button" size="sm" variant="outline" className="h-auto min-h-8 shrink whitespace-normal py-1.5" onClick={() => onOpen(budget)}>Open {budget.name}</Button>)}
      </div>}
    </div>
  );
}

/** What a positive number in this file means, if the example went the way the person says. */
function positiveMeaning(reading: StatementReading, shown: Direction, said: Direction): Direction {
  const now: Direction = reading.mapping.amountSignConvention === 'positive_is_income' ? 'in' : 'out';
  return shown === said ? now : now === 'in' ? 'out' : 'in';
}
