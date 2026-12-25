'use client';

import { useId, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { parseMoney } from '@/lib/import/files/money';
import { entryReady, leftOut, type IssueEntry, type RowFix, type RowFixes, type RowIssue } from '@/lib/import/issues';
import { readableDate } from '@/lib/import/read-rows';
import { formatCurrency } from '@/lib/utils';

const FIRST = 5;

/**
 * Rows from an import that need a person: what the file says, what we made of it, and a way to
 * fix it or leave it out. Used by every screen that reads a file.
 */
export default function RowIssues({ issues, fixes, onChange, disabled = false, use = 'import' }: {
  issues: RowIssue[];
  fixes: RowFixes;
  onChange: (fixes: RowFixes) => void;
  disabled?: boolean;
  /** Setup only adds the rows up; everywhere else they become transactions. */
  use?: 'import' | 'count';
}) {
  const fix = issues.filter((issue) => issue.kind === 'fix'), check = issues.filter((issue) => issue.kind === 'check'), skipped = leftOut(issues);
  const total = skipped.reduce((sum, group) => sum + group.rows.length, 0);
  const set = (id: string, value: RowFix) => onChange({ ...fixes, [id]: value });
  if (!issues.length) return null;
  return (
    <div className="space-y-4" data-slot="row-issues">
      {fix.length > 0 && (
        <IssueList title={`${fix.length} ${fix.length === 1 ? 'row needs' : 'rows need'} your help`} help="We couldn’t read part of these. Fill in what’s missing to add them, or leave them out." rows={fix}>
          {(issue) => <IssueRow key={issue.id} issue={issue} fix={fixes[issue.id]} onChange={(value) => set(issue.id, value)} disabled={disabled} use={use} startOpen />}
        </IssueList>
      )}
      {check.length > 0 && (
        <IssueList title={`Please check ${check.length} ${check.length === 1 ? 'row' : 'rows'}`} help="Something looked off, so we worked it out from the rest of the file." rows={check}>
          {(issue) => <IssueRow key={issue.id} issue={issue} fix={fixes[issue.id]} onChange={(value) => set(issue.id, value)} disabled={disabled} use={use} />}
        </IssueList>
      )}
      {total > 0 && (
        <details className="group rounded-lg border text-sm">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 font-medium [&::-webkit-details-marker]:hidden">
            {total} {total === 1 ? 'line' : 'lines'} left out on purpose
            <ChevronDown className="size-4 shrink-0 transition-transform group-open:rotate-180 motion-reduce:transition-none" aria-hidden />
          </summary>
          <div className="space-y-3 border-t px-3 py-3">
            {skipped.map(({ message, rows }) => (
              <div key={message}>
                <p className="font-medium">{message}{rows.length > 1 && ` (${rows.length})`}</p>
                <ul className="mt-1 space-y-1 text-xs text-muted-foreground">
                  {rows.slice(0, 10).map((row) => <li key={row.id} className="break-words">{row.original || 'Blank'}</li>)}
                  {rows.length > 10 && <li>and {rows.length - 10} more</li>}
                </ul>
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}

function IssueList({ title, help, rows, children }: { title: string; help: string; rows: RowIssue[]; children: (issue: RowIssue) => React.ReactNode }) {
  const [all, setAll] = useState(false), id = useId();
  return (
    <section aria-labelledby={id}>
      <h3 id={id} className="text-sm font-semibold">{title}</h3>
      <p className="mt-0.5 text-xs text-muted-foreground">{help}</p>
      <ul className="mt-2 space-y-2">{(all ? rows : rows.slice(0, FIRST)).map(children)}</ul>
      {!all && rows.length > FIRST && <Button type="button" variant="ghost" size="sm" className="mt-1" onClick={() => setAll(true)}>Show {rows.length - FIRST} more</Button>}
    </section>
  );
}

function IssueRow({ issue, fix, onChange, disabled, use, startOpen = false }: { issue: RowIssue; fix?: RowFix; onChange: (fix: RowFix) => void; disabled: boolean; use: 'import' | 'count'; startOpen?: boolean }) {
  const entry = fix?.entry ?? issue.entry!, include = fix?.include ?? issue.include;
  const [open, setOpen] = useState(startOpen && !fix?.include), [amount, setAmount] = useState(entry.amount === null ? '' : entry.amount.toFixed(2)), id = useId();
  const ready = entryReady(entry), name = entry.description || 'this row';
  // A row someone was filling in stays theirs to add. An incomplete one can never be imported.
  const edit = (patch: Partial<IssueEntry>) => { const next = { ...entry, ...patch }; onChange({ entry: next, include: include && entryReady(next) }); };
  return (
    <li className="rounded-lg border p-3 text-sm" data-issue={issue.kind} data-included={include || undefined}>
      <p>{issue.message}</p>
      <p className="mt-1 break-words text-xs text-muted-foreground"><span className="font-medium">In your file:</span> {issue.original}</p>
      {open ? (
        <div className="mt-3 grid grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] gap-3 sm:grid-cols-[9.5rem_1fr_7rem]">
          <div className="space-y-1"><Label htmlFor={`${id}-date`} className="text-xs">Date</Label>
            <Input id={`${id}-date`} type="date" value={entry.date} disabled={disabled} onChange={(event) => edit({ date: event.target.value })} /></div>
          <div className="order-last col-span-2 space-y-1 sm:order-none sm:col-span-1"><Label htmlFor={`${id}-name`} className="text-xs">Description</Label>
            <Input id={`${id}-name`} value={entry.description} maxLength={300} disabled={disabled} onChange={(event) => edit({ description: event.target.value })} /></div>
          <div className="space-y-1"><Label htmlFor={`${id}-amount`} className="text-xs">Amount</Label>
            <Input id={`${id}-amount`} inputMode="decimal" placeholder="0.00" value={amount} disabled={disabled} onChange={(event) => { setAmount(event.target.value); const read = parseMoney(event.target.value); edit({ amount: read ? Math.abs(read.value) : null }); }} /></div>
          <fieldset className="order-last col-span-2 flex flex-wrap items-center gap-2 sm:col-span-3" disabled={disabled}>
            <legend className="sr-only">Was this money in or out?</legend>
            {(['out', 'in'] as const).map((direction) => (
              <label key={direction} className="flex min-h-9 cursor-pointer items-center gap-2 rounded-md border px-3 has-[:checked]:border-primary has-[:checked]:bg-primary/10">
                <input type="radio" name={`${id}-way`} className="accent-[var(--primary)]" checked={entry.direction === direction} onChange={() => edit({ direction })} />{direction === 'out' ? 'Money out' : 'Money in'}
              </label>
            ))}
          </fieldset>
        </div>
      ) : (
        <p className="mt-2 flex flex-wrap items-baseline justify-between gap-x-3 font-medium">
          <span className="min-w-0 break-words">{entry.description}<span className="ml-2 text-xs font-normal text-muted-foreground">{entry.date && readableDate(entry.date)}</span></span>
          <span className={`tabular-nums ${include ? '' : 'text-muted-foreground line-through'}`}>{entry.amount === null ? 'No amount' : `${entry.direction === 'out' ? '−' : '+'}${formatCurrency(entry.amount)}`}</span>
        </p>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {!include && <Button type="button" size="sm" disabled={disabled || !ready} onClick={() => { onChange({ entry, include: true }); setOpen(false); }} aria-label={`Add ${name}`}>Add it</Button>}
        {include && open && <Button type="button" size="sm" disabled={disabled} onClick={() => setOpen(false)}>Done</Button>}
        {!open && <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={() => setOpen(true)} aria-label={`Edit ${name}`}>Edit</Button>}
        {include && !open && <Button type="button" size="sm" variant="ghost" disabled={disabled} onClick={() => onChange({ entry, include: false })} aria-label={`Leave out ${name}`}>Leave it out</Button>}
        <span className="text-xs text-muted-foreground" role="status">{include ? (use === 'count' ? 'Counted in the totals' : 'Will be imported') : ready ? 'Left out for now' : 'Left out until it has a date and an amount'}</span>
      </div>
    </li>
  );
}

/** Rows that end up in the import: what was read, plus and minus the person's choices. */
export function importCount(read: number, issues: RowIssue[], fixes: RowFixes) {
  return issues.reduce((count, issue) => { const fix = fixes[issue.id]; return !fix || issue.kind === 'left' || fix.include === issue.include ? count : count + (fix.include ? 1 : -1); }, read);
}
