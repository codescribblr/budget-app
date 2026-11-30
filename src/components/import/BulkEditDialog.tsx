'use client';

import { useState, useRef } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { DatePicker } from '@/components/ui/date-picker';
import { OptionToggle } from '@/components/ui/option-toggle';
import type { ParsedTransaction } from '@/lib/import-types';
import type { Category, Account, CreditCard } from '@/lib/types';
import { parseLocalDate, formatLocalDate, getTodayLocal } from '@/lib/date-utils';
import TagSelector from '@/components/tags/TagSelector';

interface BulkEditDialogProps {
  transactions: ParsedTransaction[];
  categories: Category[];
  accounts: Account[];
  creditCards: CreditCard[];
  open: boolean;
  onClose: () => void;
  onSave: (updates: BulkEditUpdates) => Promise<void>;
  mode?: 'edit' | 'confirm' | 'account-history';
}

export interface BulkEditUpdates {
  date?: string;
  categoryId?: number | null;
  accountId?: number | null;
  creditCardId?: number | null;
  isHistorical?: boolean;
  tagIds?: number[];
  transactionType?: 'income' | 'expense';
}

export default function BulkEditDialog(props: BulkEditDialogProps) {
  // Each opening has its own draft. Background refreshes must not reset it.
  return props.open ? <BulkEditForm {...props} /> : null;
}

function BulkEditForm({
  transactions: initialTransactions,
  categories,
  accounts,
  creditCards,
  open,
  onClose,
  onSave,
  mode = 'edit',
}: BulkEditDialogProps) {
  const confirmOnSave = mode === 'confirm';
  const settingsOnly = mode === 'account-history';
  const [transactions] = useState(initialTransactions);
  // Calculate initial values - show "Various" if different
  const getInitialDate = (): Date | null => {
    const dates = transactions.map(t => t.date);
    const allSame = dates.every(d => d === dates[0]);
    if (allSame && dates[0]) {
      return parseLocalDate(dates[0]) || getTodayLocal();
    }
    return null;
  };

  const getInitialCategory = (): number | null | 'various' => {
    const categoryIds = transactions.map(t => t.splits.length > 1 ? 'various' : (t.splits[0]?.categoryId || null));
    if (categoryIds.length === 0) return null;
    const allSame = categoryIds.every(id => id === categoryIds[0]);
    if (allSame) return categoryIds[0] || null;
    return 'various';
  };

  const getInitialAccount = (): string | 'various' => {
    if (transactions.length === 0) return 'none';
    const accountValues = transactions.map(t => {
      if (t.account_id !== undefined && t.account_id !== null) return `account-${t.account_id}`;
      if (t.credit_card_id !== undefined && t.credit_card_id !== null) return `card-${t.credit_card_id}`;
      return 'none';
    });
    const allSame = accountValues.every(v => v === accountValues[0]);
    if (allSame && accountValues[0]) return accountValues[0];
    return 'various';
  };

  const getInitialHistorical = (): boolean | 'various' => {
    const historicalValues = transactions.map(t => t.is_historical ?? false);
    const allSame = historicalValues.every(v => v === historicalValues[0]);
    if (allSame) return historicalValues[0];
    return 'various';
  };

  const getInitialTransactionType = (): 'income' | 'expense' | 'various' => {
    const transactionTypes = transactions.map(t => t.transaction_type || 'expense');
    const allSame = transactionTypes.every(t => t === transactionTypes[0]);
    if (allSame) return transactionTypes[0] as 'income' | 'expense';
    return 'various';
  };

  const [date, setDate] = useState<Date | null>(getInitialDate());
  const [categoryId, setCategoryId] = useState<number | null | 'various'>(getInitialCategory());
  const [accountValue, setAccountValue] = useState<string | 'various'>(getInitialAccount());
  const [isHistorical, setIsHistorical] = useState<boolean | 'various'>(getInitialHistorical());
  const [transactionType, setTransactionType] = useState<'income' | 'expense' | 'various'>(getInitialTransactionType());
  const [isSaving, setIsSaving] = useState(false);
  const saving = useRef(false);
  const [error, setError] = useState('');

  const getInitialTags = (): number[] => {
    const tagIds = transactions.map(t => t.tag_ids || []).flat();
    if (tagIds.length === 0) return [];
    // If all transactions have the same tags, return them
    const firstTags = transactions[0]?.tag_ids || [];
    const allSame = transactions.every(t => {
      const tTags = t.tag_ids || [];
      return tTags.length === firstTags.length && 
             tTags.every((id, idx) => id === firstTags[idx]);
    });
    return allSame ? firstTags : [];
  };

  const [selectedTagIds, setSelectedTagIds] = useState<number[]>(getInitialTags);

  const handleSave = async () => {
    if (saving.current) return;
    saving.current = true;
    setIsSaving(true);
    setError('');
    try {
      const updates: BulkEditUpdates = {};

      // Only include fields that were changed
      const initialDate = getInitialDate();
      // Only update date if it was changed from initial value
      if (date) {
        const dateStr = formatLocalDate(date);
        const initialDateStr = initialDate ? formatLocalDate(initialDate) : null;
        if (dateStr !== initialDateStr) {
          updates.date = dateStr;
        }
      }
      // If date is null and initial was not null, don't update (user cleared it but we don't support clearing)

      const initialCategory = getInitialCategory();
      if (categoryId !== 'various' && categoryId !== initialCategory) {
        updates.categoryId = categoryId;
      }

      const initialAccount = getInitialAccount();
      // Only update if value changed and is not "various"
      if (accountValue && accountValue !== 'various' && accountValue !== initialAccount) {
        if (accountValue === 'none') {
          updates.accountId = null;
          updates.creditCardId = null;
        } else if (accountValue.startsWith('account-')) {
          updates.accountId = parseInt(accountValue.replace('account-', ''));
          updates.creditCardId = null;
        } else if (accountValue.startsWith('card-')) {
          updates.creditCardId = parseInt(accountValue.replace('card-', ''));
          updates.accountId = null;
        }
      } else if (accountValue === 'various') {
        // If still "various", don't update account
        // (user needs to select a specific value)
      }

      const initialHistorical = getInitialHistorical();
      if (isHistorical !== 'various' && isHistorical !== initialHistorical) {
        updates.isHistorical = isHistorical;
      }

      const initialTags = getInitialTags();
      // Only update tags if they changed
      const tagsChanged = selectedTagIds.length !== initialTags.length ||
        !selectedTagIds.every((id, idx) => id === initialTags[idx]);
      if (tagsChanged) {
        updates.tagIds = selectedTagIds;
      }

      const initialTransactionType = getInitialTransactionType();
      if (transactionType !== 'various' && transactionType !== initialTransactionType) {
        updates.transactionType = transactionType;
      }

      // Confirmation itself is a saved decision, even when the fields are unchanged.
      if (confirmOnSave || Object.keys(updates).length > 0) {
        await onSave(updates);
      }

      onClose();
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not save these transactions. Please try again.');
    } finally {
      saving.current = false;
      setIsSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !saving.current) onClose(); }}>
      <DialogContent className="sm:max-w-[500px]" showCloseButton={!isSaving} onPointerDownOutside={(event) => event.preventDefault()}>
        <DialogHeader>
          <DialogTitle>{settingsOnly ? 'Account & history for' : 'Bulk Edit'} {transactions.length} Transaction{transactions.length !== 1 ? 's' : ''}</DialogTitle>
          <DialogDescription>
            {confirmOnSave
              ? 'Changes apply to every selected transaction. Saving confirms their envelopes and marks them ready to import.'
              : settingsOnly ? 'Apply these settings and continue reviewing envelopes when you’re ready.'
              : 'Change the fields you want to apply to every selected transaction.'}
          </DialogDescription>
        </DialogHeader>

        <fieldset className="space-y-4 py-4 min-w-0" disabled={isSaving}>
          {!settingsOnly && <>
            {/* Date */}
            <div className="space-y-2">
              <Label htmlFor="bulk-date">Date</Label>
              <DatePicker
                id="bulk-date"
                date={date || undefined}
                onDateChange={(newDate) => setDate(newDate || null)}
              />
              {date === null && (
                <p className="text-sm text-muted-foreground">Various dates selected</p>
              )}
            </div>

            {/* Category */}
            <div className="space-y-2">
              <Label htmlFor="bulk-category">Category</Label>
              <Select
                value={categoryId === 'various' ? 'various' : categoryId?.toString() || 'none'}
                onValueChange={(value) => {
                  if (value === 'various' || value === 'none') {
                    setCategoryId(value === 'none' ? null : 'various');
                  } else {
                    setCategoryId(parseInt(value));
                  }
                }}
              >
                <SelectTrigger id="bulk-category">
                  <SelectValue placeholder="Select category">
                    {categoryId === 'various' ? 'Various' : categoryId ? categories.find(c => c.id === categoryId)?.name || 'None' : 'None'}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">None</SelectItem>
                  {categories.map((category) => (
                    <SelectItem key={category.id} value={category.id.toString()}>
                      <div className="flex items-center gap-2">
                        {category.name}
                        {category.is_system && (
                          <span className="text-muted-foreground" title="System category">⚙️</span>
                        )}
                      </div>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {categoryId === 'various' && (
                <p className="text-sm text-muted-foreground">Various categories selected</p>
              )}
            </div>
          </>}

          {/* Account */}
          <div className="space-y-2">
            <Label htmlFor="bulk-account">Account</Label>
            <Select
              value={accountValue}
              onValueChange={(value) => {
                // If current value is "various", allow selecting a new value
                setAccountValue(value);
              }}
            >
              <SelectTrigger id="bulk-account">
                <SelectValue placeholder="Select account">
                  {accountValue === 'various' ? 'Various' : accountValue === 'none' || !accountValue ? 'None' : 
                   accountValue && accountValue.startsWith('account-') 
                     ? accounts.find(a => a.id === parseInt(accountValue.replace('account-', '')))?.name || 'Unknown'
                     : accountValue && accountValue.startsWith('card-')
                     ? creditCards.find(c => c.id === parseInt(accountValue.replace('card-', '')))?.name || 'Unknown'
                     : 'None'}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {getInitialAccount() === 'various' && <SelectItem value="various">Keep mixed accounts</SelectItem>}
                <SelectItem value="none">None</SelectItem>
                {accounts.map((account) => (
                  <SelectItem key={account.id} value={`account-${account.id}`}>
                    {account.name}
                  </SelectItem>
                ))}
                {creditCards.map((card) => (
                  <SelectItem key={card.id} value={`card-${card.id}`}>
                    {card.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {accountValue === 'various' && (
              <p className="text-sm text-muted-foreground">Various accounts selected</p>
            )}
          </div>

          {!settingsOnly && <>
            {/* Tags */}
            <div>
              <TagSelector
                selectedTagIds={selectedTagIds}
                onChange={setSelectedTagIds}
                placeholder="Select tags to assign..."
              />
            </div>

            {/* Transaction Type */}
            <div className="space-y-2">
              <Label htmlFor="bulk-transaction-type">Transaction Type</Label>
              <Select
                value={transactionType === 'various' ? 'various' : transactionType}
                onValueChange={(value) => {
                  if (value === 'various') {
                    setTransactionType('various');
                  } else {
                    setTransactionType(value as 'income' | 'expense');
                  }
                }}
              >
                <SelectTrigger id="bulk-transaction-type">
                  <SelectValue placeholder="Select type">
                    {transactionType === 'various' ? 'Various' : transactionType === 'income' ? 'Income' : 'Expense'}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="income">Income</SelectItem>
                  <SelectItem value="expense">Expense</SelectItem>
                </SelectContent>
              </Select>
              {transactionType === 'various' && (
                <p className="text-sm text-muted-foreground">Various types selected</p>
              )}
            </div>
          </>}

          {/* Historical */}
          {settingsOnly || getInitialHistorical() === 'various' ? (
            <div className="space-y-2">
              <Label htmlFor="bulk-historical">Historical status</Label>
              <Select
                value={isHistorical === 'various' ? 'mixed' : isHistorical ? 'historical' : 'current'}
                onValueChange={(value) => setIsHistorical(value === 'mixed' ? 'various' : value === 'historical')}
              >
                <SelectTrigger id="bulk-historical"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {getInitialHistorical() === 'various' && <SelectItem value="mixed">Keep mixed status</SelectItem>}
                  <SelectItem value="historical">Historical</SelectItem>
                  <SelectItem value="current">Current</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-sm text-muted-foreground">Historical transactions don’t affect your current budget.</p>
            </div>
          ) : (
            <div className="flex items-center space-x-2">
              <OptionToggle id="bulk-historical" checked={isHistorical === true} onCheckedChange={setIsHistorical} />
              <Label htmlFor="bulk-historical" className="cursor-pointer">
                Historical (won't affect current budget)
              </Label>
            </div>
          )}
        </fieldset>

        {error && <p className="text-sm text-destructive" role="alert">{error}</p>}

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={isSaving}>
            Cancel
          </Button>
          <Button onClick={handleSave} disabled={isSaving}>
            {isSaving ? 'Saving...' : confirmOnSave ? 'Save & mark ready' : 'Save Changes'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

