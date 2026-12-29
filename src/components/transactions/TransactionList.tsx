import { useState, useRef, useEffect } from 'react';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { DatePicker } from '@/components/ui/date-picker';
import { formatCurrency } from '@/lib/utils';
import { allTags } from '@/lib/split-tags';
import type { TransactionWithSplits, Category, Account, CreditCard } from '@/lib/types';
import { transactionMatchesListFilters, type TransactionListFilters } from '@/lib/transaction-list-filters';
import EditTransactionDialog from './EditTransactionDialog';
import BulkEditDialog, { BulkEditUpdates } from '@/components/import/BulkEditDialog';
import BulkTagDialog from '@/components/tags/BulkTagDialog';
import { Tag } from 'lucide-react';
import { toast } from 'sonner';
import { useFeature } from '@/contexts/FeatureContext';
import { parseLocalDate, formatLocalDate } from '@/lib/date-utils';
import { MoreVertical, Edit, Trash2, ArrowUpDown, ArrowUp, ArrowDown } from 'lucide-react';
import { handleApiError } from '@/lib/api-error-handler';
import { useShiftClickSelection } from '@/hooks/useShiftClickSelection';
import { TruncatedTextWithTooltip } from '@/components/ui/truncated-text-with-tooltip';
import { resolveMerchantDisplayName } from '@/lib/merchant-grouping';

interface TransactionListProps {
  transactions: TransactionWithSplits[];
  categories: Category[];
  onUpdate: () => void;
  onTransactionUpdated?: (transaction: TransactionWithSplits) => void;
  listFilters?: TransactionListFilters;
  sortBy?: 'date' | 'description' | 'merchant' | 'amount';
  sortDirection?: 'asc' | 'desc';
  onSort?: (column: 'date' | 'description' | 'merchant' | 'amount') => void;
}

interface EditingField {
  transactionId: number;
  field: 'date' | 'category' | 'account';
}

export default function TransactionList({ 
  transactions, 
  categories, 
  onUpdate,
  onTransactionUpdated,
  listFilters,
  sortBy = 'date',
  sortDirection = 'desc',
  onSort
}: TransactionListProps) {
  const [editingTransaction, setEditingTransaction] = useState<TransactionWithSplits | null>(null);
  const [isEditDialogOpen, setIsEditDialogOpen] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [transactionToDelete, setTransactionToDelete] = useState<TransactionWithSplits | null>(null);
  const [editingField, setEditingField] = useState<EditingField | null>(null);
  const [selectedTransactions, setSelectedTransactions] = useState<Set<number>>(new Set());
  const [showBulkEditDialog, setShowBulkEditDialog] = useState(false);
  const [showBulkTagDialog, setShowBulkTagDialog] = useState(false);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [creditCards, setCreditCards] = useState<CreditCard[]>([]);
  const [localTransactions, setLocalTransactions] = useState<TransactionWithSplits[]>(transactions);
  const tagsEnabled = useFeature('tags');

  // Shift-click selection handler
  const handleCheckboxClick = useShiftClickSelection(
    localTransactions,
    (transaction) => transaction.id,
    selectedTransactions,
    setSelectedTransactions
  );

  // Sync local transactions with prop changes
  useEffect(() => {
    setLocalTransactions(transactions);
  }, [transactions]);

  useEffect(() => {
    fetchAccounts();
    fetchCreditCards();
  }, []);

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

  const handleDelete = (transaction: TransactionWithSplits) => {
    setTransactionToDelete(transaction);
    setDeleteDialogOpen(true);
  };

  const confirmDeleteTransaction = async () => {
    if (!transactionToDelete) return;

    try {
      const response = await fetch(`/api/transactions/${transactionToDelete.id}`, {
        method: 'DELETE',
      });
      if (!response.ok) {
        const errorMessage = await handleApiError(response, 'Failed to delete transaction');
        throw new Error(errorMessage || 'Failed to delete transaction');
      }
      toast.success('Transaction deleted');
      setDeleteDialogOpen(false);
      setTransactionToDelete(null);
      onUpdate();
    } catch (error) {
      console.error('Error deleting transaction:', error);
      // Error toast already shown by handleApiError
    }
  };

  const handleEdit = (transaction: TransactionWithSplits) => {
    setEditingTransaction(transaction);
    setIsEditDialogOpen(true);
  };

  const formatDate = (dateString: string) => {
    const date = parseLocalDate(dateString);
    return date?.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: '2-digit',
    }) || dateString;
  };

  const applySavedTransaction = (transactionId: number, saved: TransactionWithSplits) => {
    setLocalTransactions((prev) => {
      const next = prev.map((transaction) =>
        transaction.id === transactionId ? { ...transaction, ...saved } : transaction,
      );
      if (!listFilters) return next;
      return next.filter(
        (transaction) => transaction.id !== transactionId || transactionMatchesListFilters(transaction, listFilters),
      );
    });
    setEditingField(null);
    onTransactionUpdated?.(saved);
  };

  // Inline editing handlers
  const handleInlineDateChange = async (transactionId: number, newDate: string) => {
    const transaction = localTransactions.find((item) => item.id === transactionId);
    if (!transaction) return;

    try {
      const response = await fetch(`/api/transactions/${transactionId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date: newDate }),
      });

      if (!response.ok) {
        throw new Error('Failed to update date');
      }

      const saved = (await response.json()) as TransactionWithSplits;
      applySavedTransaction(transactionId, saved?.id ? saved : { ...transaction, date: newDate });
    } catch (error) {
      console.error('Error updating date:', error);
      toast.error('Failed to update date');
    }
  };

  const handleInlineCategoryChange = async (transactionId: number, categoryId: number | null) => {
    const transaction = localTransactions.find(t => t.id === transactionId);
    if (!transaction) return;

    try {
      const splits = categoryId 
        ? [{ category_id: categoryId, amount: transaction.total_amount }]
        : [];

      const response = await fetch(`/api/transactions/${transactionId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ splits }),
      });

      if (!response.ok) {
        throw new Error('Failed to update category');
      }

      const saved = (await response.json()) as TransactionWithSplits;
      if (saved?.id) {
        applySavedTransaction(transactionId, saved);
        return;
      }

      const category = categoryId ? categories.find(c => c.id === categoryId) : null;
      const fallback: TransactionWithSplits = categoryId
        ? {
            ...transaction,
            splits: [{
              id: transaction.splits[0]?.id || 0,
              transaction_id: transaction.id,
              category_id: categoryId,
              amount: transaction.total_amount,
              category_name: category?.name || '',
              created_at: transaction.splits[0]?.created_at || new Date().toISOString(),
            }],
          }
        : { ...transaction, splits: [] };
      applySavedTransaction(transactionId, fallback);
    } catch (error) {
      console.error('Error updating category:', error);
      toast.error('Failed to update category');
    }
  };

  const handleInlineAccountChange = async (transactionId: number, accountId: number | null, creditCardId: number | null) => {
    const transaction = localTransactions.find((item) => item.id === transactionId);
    if (!transaction) return;

    try {
      const response = await fetch(`/api/transactions/${transactionId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          account_id: accountId,
          credit_card_id: creditCardId,
        }),
      });

      if (!response.ok) {
        throw new Error('Failed to update account');
      }

      const saved = (await response.json()) as TransactionWithSplits;
      if (saved?.id) {
        applySavedTransaction(transactionId, saved);
        return;
      }

      const account = accountId ? accounts.find(a => a.id === accountId) : null;
      const creditCard = creditCardId ? creditCards.find(c => c.id === creditCardId) : null;
      applySavedTransaction(transactionId, {
        ...transaction,
        account_id: accountId,
        credit_card_id: creditCardId,
        account_name: account?.name || null,
        credit_card_name: creditCard?.name || null,
      });
    } catch (error) {
      console.error('Error updating account:', error);
      toast.error('Failed to update account');
    }
  };

  // Bulk edit handler
  const handleBulkEditSave = async (updates: BulkEditUpdates) => {
    const selectedItems = localTransactions.filter(t => selectedTransactions.has(t.id));

    try {
      const response = await fetch('/api/transactions/bulk-update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transactionIds: Array.from(selectedTransactions),
          updates,
        }),
      });

      if (!response.ok) {
        throw new Error('Failed to update transactions');
      }

      // Update local state inline without reloading
      setLocalTransactions(prev => prev.map(t => {
        if (!selectedTransactions.has(t.id)) {
          return t;
        }

        const updated = { ...t };

        if (updates.date !== undefined) {
          updated.date = updates.date;
        }

        if (updates.categoryId !== undefined) {
          const category = updates.categoryId ? categories.find(c => c.id === updates.categoryId) : null;
          if (updates.categoryId) {
            const existingSplit = t.splits[0];
            // Splits with their own tags stay separate, as the server keeps them.
            updated.splits = t.splits.some(split => split.tags?.length)
              ? t.splits.map(split => ({ ...split, category_id: updates.categoryId!, category_name: category?.name || '' }))
              : [{
                  id: existingSplit?.id || 0,
                  transaction_id: t.id,
                  category_id: updates.categoryId,
                  amount: t.total_amount,
                  category_name: category?.name || '',
                  created_at: existingSplit?.created_at || new Date().toISOString(),
                }];
          } else {
            updated.splits = [];
          }
        }

        if (updates.accountId !== undefined) {
          updated.account_id = updates.accountId;
          const account = updates.accountId ? accounts.find(a => a.id === updates.accountId) : null;
          updated.account_name = account?.name || null;
        }
        if (updates.creditCardId !== undefined) {
          updated.credit_card_id = updates.creditCardId;
          const creditCard = updates.creditCardId ? creditCards.find(c => c.id === updates.creditCardId) : null;
          updated.credit_card_name = creditCard?.name || null;
        }
        if (updates.accountId === null && updates.creditCardId === null) {
          updated.account_id = null;
          updated.credit_card_id = null;
          updated.account_name = null;
          updated.credit_card_name = null;
        }

        if (updates.isHistorical !== undefined) {
          updated.is_historical = updates.isHistorical;
        }

        if (updates.transactionType !== undefined) {
          updated.transaction_type = updates.transactionType;
        }

        return updated;
      }));

      setSelectedTransactions(new Set());
      toast.success(`Updated ${selectedItems.length} transaction${selectedItems.length !== 1 ? 's' : ''}`);
      // Note: Removed onUpdate() call to avoid full page reload - updates are inline
      // Dialog will close via BulkEditDialog's onClose callback
    } catch (error: any) {
      console.error('Error saving bulk edits:', error);
      toast.error(error.message || 'Failed to save bulk edits');
    }
  };

  // DatePicker wrapper component
  function DatePickerWrapper({
    transactionId,
    date,
    onDateChange,
    onClose,
  }: {
    transactionId: number;
    date: string;
    onDateChange: (date: Date | undefined) => void;
    onClose: () => void;
  }) {
    const wrapperRef = useRef<HTMLDivElement>(null);
    const timeoutRef = useRef<NodeJS.Timeout | null>(null);

    useEffect(() => {
      const handleClickOutside = (event: MouseEvent) => {
        if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node)) {
          const target = event.target as HTMLElement;
          if (target.closest('[role="dialog"]') || target.closest('.rdp')) {
            return;
          }
          if (timeoutRef.current) {
            clearTimeout(timeoutRef.current);
          }
          timeoutRef.current = setTimeout(() => {
            onClose();
          }, 100);
        }
      };

      document.addEventListener('mousedown', handleClickOutside);
      return () => {
        document.removeEventListener('mousedown', handleClickOutside);
        if (timeoutRef.current) {
          clearTimeout(timeoutRef.current);
        }
      };
    }, [onClose]);

    return (
      <div ref={wrapperRef} onClick={(e) => e.stopPropagation()}>
        <DatePicker
          date={parseLocalDate(date)}
          onDateChange={onDateChange}
        />
      </div>
    );
  }

  if (localTransactions.length === 0) {
    return (
      <div className="text-center text-muted-foreground py-8">
        No transactions yet. Add your first transaction to get started!
      </div>
    );
  }

  return (
    <>
      {/* Mobile Card View */}
      <div className="md:hidden space-y-3">
        {localTransactions.map((transaction) => (
          <div key={transaction.id} className="border rounded-lg p-4 space-y-3">
            <div className="flex items-start justify-between">
              <div className="flex-1">
                <div className="font-medium text-sm mb-1">{transaction.description}</div>
                <div className="text-xs text-muted-foreground">{formatDate(transaction.date)}</div>
              </div>
              <div className="flex items-center gap-2">
                <div className={`font-semibold text-sm ${transaction.transaction_type === 'income' ? 'text-green-600 theme-text-accent' : 'text-red-600 theme-text-danger'}`}>
                  {formatCurrency(transaction.total_amount)}
                </div>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="sm" className="h-8 w-8 p-0">
                      <MoreVertical className="h-4 w-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onClick={() => handleEdit(transaction)}>
                      <Edit className="mr-2 h-4 w-4" />
                      Edit
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => handleDelete(transaction)} variant="destructive">
                      <Trash2 className="mr-2 h-4 w-4" />
                      Delete
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </div>

            {(() => {
              const merchantLabel = resolveMerchantDisplayName(
                transaction.description,
                transaction.merchant_name
              );
              return merchantLabel ? (
                <div className="text-xs">
                  <span className="text-muted-foreground">Merchant: </span>
                  <span>{merchantLabel}</span>
                </div>
              ) : null;
            })()}

            <div className="flex flex-wrap gap-1">
              {transaction.splits.map((split) => (
                <Badge key={split.id} variant="secondary" className="text-xs">
                  {split.category_name}: {formatCurrency(split.amount)}
                </Badge>
              ))}
            </div>

            {tagsEnabled && allTags(transaction).length > 0 && (
              <div className="flex flex-wrap gap-1 mt-1">
                {allTags(transaction).slice(0, 3).map((tag) => (
                  <Badge
                    key={tag.id}
                    variant="outline"
                    className="text-xs cursor-pointer hover:bg-muted"
                    onClick={() => window.location.href = `/transactions?tags=${tag.id}`}
                  >
                    {tag.color && (
                      <div
                        className="w-2 h-2 rounded-full mr-1"
                        style={{ backgroundColor: tag.color }}
                      />
                    )}
                    {tag.name}
                  </Badge>
                ))}
                {allTags(transaction).length > 3 && (
                  <Badge variant="outline" className="text-xs">
                    +{allTags(transaction).length - 3} more
                  </Badge>
                )}
              </div>
            )}

            {(transaction.account_name || transaction.credit_card_name) && (
              <div className="text-xs">
                <span className="text-muted-foreground">Account: </span>
                <Badge variant="outline" className="text-xs">
                  {transaction.account_name || transaction.credit_card_name}
                </Badge>
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Desktop Table View */}
      <div className="hidden md:block overflow-x-auto">
        <div className="mb-4 flex items-center gap-2">
          <Button
            onClick={() => setShowBulkEditDialog(true)}
            variant="outline"
            disabled={selectedTransactions.size < 2}
          >
            <Edit className="h-4 w-4 mr-2" />
            Bulk Edit {selectedTransactions.size > 0 ? `(${selectedTransactions.size})` : ''}
          </Button>
          {tagsEnabled && (
            <Button
              onClick={() => setShowBulkTagDialog(true)}
              variant="outline"
              disabled={selectedTransactions.size < 1}
            >
              <Tag className="h-4 w-4 mr-2" />
              Bulk Tag {selectedTransactions.size > 0 ? `(${selectedTransactions.size})` : ''}
            </Button>
          )}
          {selectedTransactions.size > 0 && (
            <Button
              onClick={() => setSelectedTransactions(new Set())}
              variant="ghost"
              size="sm"
            >
              Clear Selection
            </Button>
          )}
        </div>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-12">
                <Checkbox
                  checked={selectedTransactions.size === localTransactions.length && localTransactions.length > 0}
                  onCheckedChange={(checked) => {
                    if (checked) {
                      setSelectedTransactions(new Set(localTransactions.map(t => t.id)));
                    } else {
                      setSelectedTransactions(new Set());
                    }
                  }}
                />
              </TableHead>
              <TableHead className="w-20">
                <button
                  onClick={() => onSort?.('date')}
                  className="flex items-center gap-1 hover:text-foreground transition-colors"
                >
                  Date
                  {sortBy === 'date' ? (
                    sortDirection === 'asc' ? (
                      <ArrowUp className="h-4 w-4" />
                    ) : (
                      <ArrowDown className="h-4 w-4" />
                    )
                  ) : (
                    <ArrowUpDown className="h-4 w-4 opacity-50" />
                  )}
                </button>
              </TableHead>
              <TableHead className="min-w-[200px]">
                <button
                  onClick={() => onSort?.('description')}
                  className="flex items-center gap-1 hover:text-foreground transition-colors"
                >
                  Description
                  {sortBy === 'description' ? (
                    sortDirection === 'asc' ? (
                      <ArrowUp className="h-4 w-4" />
                    ) : (
                      <ArrowDown className="h-4 w-4" />
                    )
                  ) : (
                    <ArrowUpDown className="h-4 w-4 opacity-50" />
                  )}
                </button>
              </TableHead>
              <TableHead className="w-32">
                <button
                  onClick={() => onSort?.('merchant')}
                  className="flex items-center gap-1 hover:text-foreground transition-colors"
                >
                  Merchant
                  {sortBy === 'merchant' ? (
                    sortDirection === 'asc' ? (
                      <ArrowUp className="h-4 w-4" />
                    ) : (
                      <ArrowDown className="h-4 w-4" />
                    )
                  ) : (
                    <ArrowUpDown className="h-4 w-4 opacity-50" />
                  )}
                </button>
              </TableHead>
              <TableHead className="min-w-[150px]">Categories</TableHead>
              <TableHead className="w-32">Account</TableHead>
              <TableHead className="text-right w-24">
                <button
                  onClick={() => onSort?.('amount')}
                  className="flex items-center justify-end gap-1 ml-auto hover:text-foreground transition-colors"
                >
                  Amount
                  {sortBy === 'amount' ? (
                    sortDirection === 'asc' ? (
                      <ArrowUp className="h-4 w-4" />
                    ) : (
                      <ArrowDown className="h-4 w-4" />
                    )
                  ) : (
                    <ArrowUpDown className="h-4 w-4 opacity-50" />
                  )}
                </button>
              </TableHead>
              <TableHead className="text-right w-32">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {localTransactions.map((transaction) => {
              const isEditingDate = editingField?.transactionId === transaction.id && editingField?.field === 'date';
              const isEditingCategory = editingField?.transactionId === transaction.id && editingField?.field === 'category';
              const isEditingAccount = editingField?.transactionId === transaction.id && editingField?.field === 'account';
              const isSelected = selectedTransactions.has(transaction.id);

              return (
              <TableRow key={transaction.id}>
                {/* Selection Checkbox */}
                <TableCell onClick={(e) => e.stopPropagation()}>
                  <Checkbox
                    checked={isSelected}
                    onClick={(e) => {
                      const checked = !isSelected;
                      handleCheckboxClick(transaction.id, e, checked);
                    }}
                    onCheckedChange={() => {}} // Required for controlled checkbox
                  />
                </TableCell>
                {/* Date Cell - Inline Editable */}
                <TableCell 
                  className="whitespace-nowrap text-xs cursor-pointer hover:bg-muted/50"
                  onClick={() => !isEditingDate && setEditingField({ transactionId: transaction.id, field: 'date' })}
                >
                  {isEditingDate ? (
                    <DatePickerWrapper
                      transactionId={transaction.id}
                      date={transaction.date}
                      onDateChange={(date) => {
                        if (date) {
                          handleInlineDateChange(transaction.id, formatLocalDate(date));
                        }
                        setEditingField(null);
                      }}
                      onClose={() => setEditingField(null)}
                    />
                  ) : (
                    formatDate(transaction.date)
                  )}
                </TableCell>
                <TableCell className="font-medium text-sm max-w-[250px]">
                  <TruncatedTextWithTooltip text={transaction.description} />
                  {tagsEnabled && allTags(transaction).length > 0 && (
                    <div className="flex flex-wrap gap-1 mt-1">
                      {allTags(transaction).slice(0, 3).map((tag) => (
                        <Badge
                          key={tag.id}
                          variant="secondary"
                          className="text-xs cursor-pointer hover:bg-muted"
                          onClick={(e) => {
                            e.stopPropagation();
                            // Navigate to filtered transactions
                            window.location.href = `/transactions?tags=${tag.id}`;
                          }}
                        >
                          {tag.color && (
                            <div
                              className="w-2 h-2 rounded-full mr-1"
                              style={{ backgroundColor: tag.color }}
                            />
                          )}
                          {tag.name}
                        </Badge>
                      ))}
                      {allTags(transaction).length > 3 && (
                        <Badge variant="secondary" className="text-xs">
                          +{allTags(transaction).length - 3} more
                        </Badge>
                      )}
                    </div>
                  )}
                </TableCell>
                <TableCell className="whitespace-nowrap">
                  {(() => {
                    const merchantLabel = resolveMerchantDisplayName(
                      transaction.description,
                      transaction.merchant_name
                    );
                    return merchantLabel ? (
                      <Badge variant="outline" className="text-xs max-w-[120px] block">
                        <TruncatedTextWithTooltip text={merchantLabel} />
                      </Badge>
                    ) : (
                      <span className="text-xs text-muted-foreground">—</span>
                    );
                  })()}
                </TableCell>
                {/* Category Cell - Inline Editable */}
                <TableCell 
                  className="cursor-pointer hover:bg-muted/50"
                  onClick={() => !isEditingCategory && setEditingField({ transactionId: transaction.id, field: 'category' })}
                >
                  {isEditingCategory ? (
                    <Select
                      value={transaction.splits[0]?.category_id?.toString() || 'none'}
                      onValueChange={(value) => {
                        const categoryId = value === 'none' ? null : parseInt(value);
                        handleInlineCategoryChange(transaction.id, categoryId);
                      }}
                      onOpenChange={(open) => {
                        if (!open) {
                          setEditingField(null);
                        }
                      }}
                    >
                      <SelectTrigger className="h-8">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">None</SelectItem>
                        {categories.map((category) => (
                          <SelectItem key={category.id} value={category.id.toString()}>
                            {category.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ) : (
                    <div className="flex flex-wrap gap-1">
                      {transaction.splits.length > 0 ? (
                        transaction.splits.map((split) => (
                          <Badge key={split.id} variant="secondary" className="text-xs whitespace-nowrap">
                            {split.category_name}: {formatCurrency(split.amount)}
                          </Badge>
                        ))
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </div>
                  )}
                </TableCell>
                {/* Account Cell - Inline Editable */}
                <TableCell 
                  className="whitespace-nowrap text-xs cursor-pointer hover:bg-muted/50"
                  onClick={() => !isEditingAccount && setEditingField({ transactionId: transaction.id, field: 'account' })}
                >
                  {isEditingAccount ? (
                    <Select
                      value={
                        transaction.account_id 
                          ? `account-${transaction.account_id}` 
                          : transaction.credit_card_id 
                          ? `card-${transaction.credit_card_id}` 
                          : 'none'
                      }
                      onValueChange={(value) => {
                        if (value === 'none') {
                          handleInlineAccountChange(transaction.id, null, null);
                        } else if (value.startsWith('account-')) {
                          handleInlineAccountChange(transaction.id, parseInt(value.replace('account-', '')), null);
                        } else if (value.startsWith('card-')) {
                          handleInlineAccountChange(transaction.id, null, parseInt(value.replace('card-', '')));
                        }
                      }}
                      onOpenChange={(open) => {
                        if (!open) {
                          setEditingField(null);
                        }
                      }}
                    >
                      <SelectTrigger className="h-8">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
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
                  ) : (
                    transaction.account_name ? (
                      <Badge variant="outline" className="text-xs">
                        {transaction.account_name}
                      </Badge>
                    ) : transaction.credit_card_name ? (
                      <Badge variant="outline" className="text-xs">
                        {transaction.credit_card_name}
                      </Badge>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )
                  )}
                </TableCell>
                <TableCell className={`text-right font-semibold text-sm whitespace-nowrap ${
                  transaction.transaction_type === 'income' 
                    ? 'text-green-600 theme-text-accent'
                    : 'text-red-600 theme-text-danger'
                }`}>
                  {formatCurrency(transaction.total_amount)}
                </TableCell>
                <TableCell className="text-right">
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="sm" className="h-8 w-8 p-0">
                        <MoreVertical className="h-4 w-4" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onClick={() => handleEdit(transaction)}>
                        <Edit className="mr-2 h-4 w-4" />
                        Edit
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => handleDelete(transaction)} variant="destructive">
                        <Trash2 className="mr-2 h-4 w-4" />
                        Delete
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </TableCell>
              </TableRow>
            );
            })}
          </TableBody>
        </Table>
      </div>

      {editingTransaction && (
        <EditTransactionDialog
          isOpen={isEditDialogOpen}
          onClose={() => {
            setIsEditDialogOpen(false);
            setEditingTransaction(null);
          }}
          transaction={editingTransaction}
          categories={categories}
          onSuccess={onUpdate}
        />
      )}

      {/* Bulk Edit Dialog */}
      {showBulkEditDialog && (
        <BulkEditDialog
          transactions={localTransactions
            .filter(t => selectedTransactions.has(t.id))
            .map(t => ({
              id: `transaction-${t.id}`,
              date: t.date,
              description: t.description,
              amount: t.total_amount,
              transaction_type: t.transaction_type,
              account_id: t.account_id,
              credit_card_id: t.credit_card_id,
              is_historical: t.is_historical,
              splits: t.splits.map(s => ({
                categoryId: s.category_id,
                categoryName: s.category_name,
                amount: s.amount,
              })),
              merchant: resolveMerchantDisplayName(t.description, t.merchant_name),
              status: 'pending' as const,
              isDuplicate: false,
              duplicateType: null,
              originalData: '',
              hash: '',
            }))}
          categories={categories}
          accounts={accounts}
          creditCards={creditCards}
          open={showBulkEditDialog}
          onClose={() => setShowBulkEditDialog(false)}
          onSave={handleBulkEditSave}
        />
      )}

      {/* Bulk Tag Dialog */}
      {tagsEnabled && showBulkTagDialog && (
        <BulkTagDialog
          isOpen={showBulkTagDialog}
          onClose={() => setShowBulkTagDialog(false)}
          transactionIds={Array.from(selectedTransactions)}
          onSuccess={() => {
            setSelectedTransactions(new Set());
            onUpdate();
          }}
        />
      )}

      {/* Delete Transaction Confirmation Dialog */}
      <AlertDialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Transaction?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div>
                Are you sure you want to delete this transaction?
                {transactionToDelete && (
                  <>
                    <div className="mt-2 text-sm font-medium">
                      {transactionToDelete.description}
                    </div>
                    <div className="mt-1 text-sm text-muted-foreground">
                      Date: {parseLocalDate(transactionToDelete.date)?.toLocaleDateString()} • Amount: {formatCurrency(transactionToDelete.total_amount)}
                    </div>
                  </>
                )}
                <div className="mt-2 text-destructive font-semibold">
                  This action cannot be undone.
                </div>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => {
              setDeleteDialogOpen(false);
              setTransactionToDelete(null);
            }}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={confirmDeleteTransaction}
            >
              Delete Transaction
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}


