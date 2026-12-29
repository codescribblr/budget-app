import { toast } from 'sonner';
import { useState, useEffect } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { OptionToggle } from '@/components/ui/option-toggle';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { DatePicker } from '@/components/ui/date-picker';
import { formatCurrency } from '@/lib/utils';
import type { Category, Account, CreditCard } from '@/lib/types';
import { formatLocalDate, getTodayLocal } from '@/lib/date-utils';
import { handleApiError } from '@/lib/api-error-handler';
import TagSelector, { useTagList } from '@/components/tags/TagSelector';
import { removePart, tagPart, tagWhole } from '@/lib/split-tags';
import { useFeature } from '@/contexts/FeatureContext';
import { TransactionCategorySelectLabel } from '@/components/transactions/TransactionCategorySelectLabel';
import {
  TRANSACTION_CATEGORIES_API,
  filterCategoriesForTransactionSelect,
  sortCategoriesForTransactionSelect,
} from '@/lib/transaction-categories';

interface AddTransactionDialogProps {
  isOpen: boolean;
  onClose: () => void;
  categories: Category[];
  onSuccess: () => void;
  onCommit?: (payload: Record<string, unknown>) => Promise<void>;
  uncertain?: boolean;
}

interface Split {
  category_id: number;
  amount: string;
  tag_ids?: number[];
}

export default function AddTransactionDialog({
  isOpen,
  onClose,
  categories,
  onSuccess, onCommit, uncertain,
}: AddTransactionDialogProps) {
  const [date, setDate] = useState<Date>(getTodayLocal());
  const [description, setDescription] = useState('');
  const [splits, setSplits] = useState<Split[]>([{ category_id: 0, amount: '' }]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [creditCards, setCreditCards] = useState<CreditCard[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState<number | null>(null);
  const [selectedCreditCardId, setSelectedCreditCardId] = useState<number | null>(null);
  const [transactionType, setTransactionType] = useState<'income' | 'expense'>('expense');
  const [selectedTagIds, setSelectedTagIds] = useState<number[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showArchivedCategories, setShowArchivedCategories] = useState(false);
  const [availableCategories, setAvailableCategories] = useState<Category[]>(categories);
  const tagsEnabled = useFeature('tags');
  const tagList = useTagList(tagsEnabled && isOpen);

  useEffect(() => {
    if (isOpen) {
      fetchAccounts();
      fetchCreditCards();
      // Reset form when dialog opens
      setDate(getTodayLocal());
      setDescription('');
      setSplits([{ category_id: 0, amount: '' }]);
      setSelectedAccountId(null);
      setSelectedCreditCardId(null);
      setTransactionType('expense');
      setSelectedTagIds([]);
      setIsSubmitting(false);
      setShowArchivedCategories(false);
      setAvailableCategories(categories);
    }
  }, [isOpen]);

  useEffect(() => {
    // Keep availableCategories in sync if parent categories change
    if (!showArchivedCategories) {
      setAvailableCategories(categories);
    }
  }, [categories, showArchivedCategories]);

  useEffect(() => {
    const fetchArchivedIfNeeded = async () => {
      if (!isOpen) return;
      if (!showArchivedCategories) return;
      try {
        const res = await fetch(TRANSACTION_CATEGORIES_API);
        if (!res.ok) return;
        const data = await res.json();
        setAvailableCategories(Array.isArray(data) ? data : categories);
      } catch (e) {
        console.error('Failed to load archived categories:', e);
      }
    };
    fetchArchivedIfNeeded();
  }, [isOpen, showArchivedCategories]);

  const fetchAccounts = async () => {
    const response = await fetch('/api/accounts');
    const data = await response.json();
    setAccounts(data);
  };

  const fetchCreditCards = async () => {
    const response = await fetch('/api/credit-cards');
    const data = await response.json();
    setCreditCards(data);
  };

  const handleAccountChange = (value: string) => {
    if (value === 'none') {
      setSelectedAccountId(null);
      setSelectedCreditCardId(null);
    } else if (value.startsWith('account-')) {
      setSelectedAccountId(parseInt(value.replace('account-', '')));
      setSelectedCreditCardId(null);
    } else if (value.startsWith('card-')) {
      setSelectedCreditCardId(parseInt(value.replace('card-', '')));
      setSelectedAccountId(null);
    }
  };

  const getAccountValue = (): string => {
    if (selectedAccountId) return `account-${selectedAccountId}`;
    if (selectedCreditCardId) return `card-${selectedCreditCardId}`;
    return 'none';
  };

  const handleAddSplit = () => {
    setSplits([...splits, { category_id: 0, amount: '' }]);
  };

  const tagging = { tag_ids: selectedTagIds, splits };
  const setTagging = ({ tag_ids, splits }: typeof tagging) => {
    setSelectedTagIds(tag_ids);
    setSplits(splits);
  };

  const handleRemoveSplit = (index: number) => {
    if (splits.length === 1) return;
    setTagging(removePart(tagging, index));
  };

  const handleSplitChange = (index: number, field: keyof Split, value: string | number) => {
    const newSplits = [...splits];
    newSplits[index] = { ...newSplits[index], [field]: value };
    setSplits(newSplits);
  };

  const calculateTotal = () => {
    return splits.reduce((sum, split) => sum + (parseFloat(split.amount) || 0), 0);
  };

  const handleSubmit = async () => {
    // Prevent double submission
    if (isSubmitting) {
      return;
    }

    // Validation
    if (!description.trim()) {
      alert('Please enter a description');
      return;
    }

    const validSplits = splits.filter(s => s.category_id > 0 && parseFloat(s.amount) > 0);
    if (validSplits.length === 0) {
      alert('Please add at least one category with an amount');
      return;
    }

    setIsSubmitting(true);

    try {
      const payload = {
          date: formatLocalDate(date),
          description,
          transaction_type: transactionType,
          account_id: selectedAccountId || null,
          credit_card_id: selectedCreditCardId || null,
          tag_ids: selectedTagIds,
          splits: validSplits.map(s => ({
            category_id: s.category_id,
            amount: parseFloat(s.amount),
            tag_ids: s.tag_ids ?? [],
          })),
        };
      if (onCommit) await onCommit(payload);
      else {
        const response = await fetch('/api/transactions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
        if (!response.ok) { const message = await handleApiError(response, 'Failed to add transaction'); throw new Error(message || 'Failed to add transaction'); }
      }
      // Reset form
      setDate(getTodayLocal());
      setDescription('');
      setSplits([{ category_id: 0, amount: '' }]);
      setSelectedAccountId(null);
      setSelectedCreditCardId(null);
      setSelectedTagIds([]);
      setIsSubmitting(false);
      onSuccess();
      onClose();
    } catch (error) {
      console.error('Error adding transaction:', error);
      if (onCommit) toast.error(error instanceof Error ? error.message : 'Could not confirm this transaction.');
      setIsSubmitting(false);
      // Error toast already shown by handleApiError
      // Button will be re-enabled so user can try again
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Add Transaction</DialogTitle>
        </DialogHeader>
        <div className="min-w-0 space-y-4 pt-4">
          {uncertain && <p role="status" className="nl-notice">Check the outcome before creating another transaction. The same operation cannot be added twice.</p>}
          <fieldset disabled={uncertain} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <Label htmlFor="date">Date</Label>
              <DatePicker
                id="date"
                date={date}
                onDateChange={(newDate) => setDate(newDate || new Date())}
              />
            </div>
            <div>
              <Label htmlFor="description">Description</Label>
              <Input
                id="description"
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="e.g., Grocery shopping at Walmart"
              />
            </div>
          </div>

          <div>
            <Label htmlFor="transactionType">Transaction Type</Label>
            <Select
              value={transactionType}
              onValueChange={(value) => setTransactionType(value as 'income' | 'expense')}
            >
              <SelectTrigger id="transactionType">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="expense">Expense</SelectItem>
                <SelectItem value="income">Income</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div>
            <Label htmlFor="account">Account/Card (Optional)</Label>
            <Select value={getAccountValue()} onValueChange={handleAccountChange}>
              <SelectTrigger id="account" className="max-w-full">
                <SelectValue placeholder="None" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">None</SelectItem>
                {accounts.length > 0 && (
                  <>
                    <div className="px-2 py-1.5 text-xs font-semibold text-muted-foreground">Accounts</div>
                    {accounts.map((account) => (
                      <SelectItem key={account.id} value={`account-${account.id}`}>
                        {account.name}
                      </SelectItem>
                    ))}
                  </>
                )}
                {creditCards.length > 0 && (
                  <>
                    <div className="px-2 py-1.5 text-xs font-semibold text-muted-foreground">Credit Cards</div>
                    {creditCards.map((card) => (
                      <SelectItem key={card.id} value={`card-${card.id}`}>
                        {card.name}
                      </SelectItem>
                    ))}
                  </>
                )}
              </SelectContent>
            </Select>
          </div>

          {tagsEnabled && (
            <div>
              <TagSelector
                selectedTagIds={selectedTagIds}
                onChange={(ids) => setTagging(tagWhole(tagging, ids))}
                list={tagList}
                label={splits.length > 1 ? 'Tags for the whole transaction' : 'Tags'}
                transactionDescription={description}
                categoryIds={splits.map(s => s.category_id).filter(id => id > 0)}
              />
            </div>
          )}

          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="space-y-1">
                <Label>Category Splits</Label>
                <div className="flex items-center gap-2">
                  <OptionToggle
                    id="show-archived-categories"
                    checked={showArchivedCategories}
                    onCheckedChange={(v) => setShowArchivedCategories(!!v)}
                  />
                  <Label htmlFor="show-archived-categories" className="text-xs text-muted-foreground font-normal">
                    Show archived categories
                  </Label>
                </div>
              </div>
              <Button type="button" variant="outline" size="sm" onClick={handleAddSplit}>
                Add Split
              </Button>
            </div>

            {splits.map((split, index) => (
              <div key={index} className="space-y-2">
                <div className="flex gap-2 items-end">
                  <div className="flex-1 min-w-0">
                    <Label htmlFor={`category-${index}`}>Category</Label>
                    <Select
                      value={split.category_id ? split.category_id.toString() : ''}
                      onValueChange={(value) => handleSplitChange(index, 'category_id', parseInt(value))}
                    >
                      <SelectTrigger id={`category-${index}`} className="w-full">
                        <SelectValue placeholder="Select category" />
                      </SelectTrigger>
                      <SelectContent>
                        {sortCategoriesForTransactionSelect(
                          filterCategoriesForTransactionSelect(availableCategories, {
                            showArchivedCategories,
                          })
                        ).map((category) => (
                          <SelectItem key={category.id} value={category.id.toString()}>
                            <TransactionCategorySelectLabel category={category} />
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="w-24 sm:w-32">
                    <Label htmlFor={`amount-${index}`}>Amount</Label>
                    <Input
                      id={`amount-${index}`}
                      type="number"
                      step="0.01"
                      value={split.amount}
                      onChange={(e) => handleSplitChange(index, 'amount', e.target.value)}
                      placeholder="0.00"
                    />
                  </div>
                  {splits.length > 1 && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => handleRemoveSplit(index)}
                    >
                      Remove
                    </Button>
                  )}
                </div>
                {tagsEnabled && splits.length > 1 && (
                  <TagSelector
                    compact
                    list={tagList}
                    label={`Tags for split ${index + 1}`}
                    placeholder="Tag this split"
                    selectedTagIds={split.tag_ids ?? []}
                    onChange={(ids) => setTagging(tagPart(tagging, index, ids))}
                  />
                )}
              </div>
            ))}
          </div>

          <div className="p-4 bg-muted rounded-md">
            <div className="flex justify-between items-center">
              <span className="font-medium">Total Amount:</span>
              <span className="text-xl font-bold">{formatCurrency(calculateTotal())}</span>
            </div>
          </div>

          </fieldset>
          <div className="flex justify-end gap-2 pt-4">
            <Button variant="outline" onClick={onClose} disabled={isSubmitting}>
              Cancel
            </Button>
            <Button onClick={handleSubmit} disabled={isSubmitting}>
              {isSubmitting ? 'Saving…' : uncertain ? 'Check transaction outcome' : 'Add Transaction'}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}


