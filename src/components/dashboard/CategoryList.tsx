import { useState, useEffect } from 'react';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { Progress } from '@/components/ui/progress';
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
import { formatCurrency } from '@/lib/utils';
import type { Category, DashboardSummary } from '@/lib/types';
import { toast } from 'sonner';
import { Check, X, Settings, GripVertical, Save, MoreVertical, Edit, Trash2, ChevronLeft, ChevronRight } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { handleApiError } from '@/lib/api-error-handler';
import { useFeature } from '@/contexts/FeatureContext';
import { HelpTooltip } from '@/components/ui/help-tooltip';
import { LoadingSpinner } from '@/components/ui/loading-spinner';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Slider } from '@/components/ui/slider';
import { FundingProgressIndicator } from '@/components/categories/FundingProgressIndicator';
import {
  formatBudgetMonthLabel,
  monthKeyFromDate,
  nextMonthKey,
  previousMonthKey,
  persistBudgetViewMonthChoice,
  resolveBudgetViewMonthOnMount,
} from '@/lib/budget-view-month';
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  DragEndEvent,
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';

interface CategoryListProps {
  categories: Category[];
  summary: DashboardSummary | null;
  onUpdate: (updatedCategories: Category[]) => void;
  onUpdateSummary?: () => void;
  disabled?: boolean;
  onEditDialogReady?: (openEditDialog: (category: Category) => void) => void;
}

interface SortableRowProps {
  category: Category;
  spent: number;
  ytdSpent?: number;
  budget: number;
  remaining: number;
  percentUsed: number;
  isReorderMode: boolean;
  editingBalanceId: number | null;
  editingBalanceValue: string;
  setEditingBalanceValue: (value: string) => void;
  startEditingBalance: (category: Category) => void;
  saveInlineBalance: (categoryId: number) => void;
  cancelEditingBalance: () => void;
  openEditDialog: (category: Category) => void;
  handleDeleteCategory: (category: Category) => void;
  getBudgetStatusColor: (percentUsed: number) => string;
  getProgressBarColor: (percentUsed: number) => string;
  disabled?: boolean;
}

function SortableRow({
  category,
  spent,
  ytdSpent,
  budget,
  remaining,
  percentUsed,
  isReorderMode,
  editingBalanceId,
  editingBalanceValue,
  setEditingBalanceValue,
  startEditingBalance,
  saveInlineBalance,
  cancelEditingBalance,
  openEditDialog,
  handleDeleteCategory,
  getBudgetStatusColor,
  getProgressBarColor,
  disabled = false,
}: SortableRowProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: category.id, disabled: !isReorderMode });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };

  return (
    <TableRow ref={setNodeRef} style={style} {...attributes}>
      {isReorderMode && (
        <TableCell className="w-[10%]">
          <div
            {...listeners}
            className="cursor-grab active:cursor-grabbing text-muted-foreground hover:text-foreground"
          >
            <GripVertical className="h-5 w-5" />
          </div>
        </TableCell>
      )}
      <TableCell className="font-medium">
        <a
          href={`/categories/${category.id}`}
          className="hover:underline cursor-pointer"
        >
          {category.name}
        </a>
      </TableCell>
      <TableCell>
        {category.category_type === 'accumulation' || category.category_type === 'target_balance' ? (
          <FundingProgressIndicator 
            category={category} 
            spent={spent}
            ytdSpent={category.category_type === 'accumulation' ? ytdSpent : undefined}
            showSpentForAccumulation={category.category_type === 'accumulation'}
          />
        ) : budget > 0 ? (
          <div className="space-y-1">
            <div className="flex justify-between text-xs">
              <span className={getBudgetStatusColor(percentUsed)}>
                {percentUsed.toFixed(0)}% used
              </span>
              <span className="text-muted-foreground">
                {formatCurrency(remaining)} left
              </span>
            </div>
            <div className="relative">
              <Progress
                value={Math.min(percentUsed, 100)}
                className="h-2"
              />
              <div
                className={`absolute top-0 left-0 h-2 rounded-full transition-all ${getProgressBarColor(percentUsed)}`}
                style={{ width: `${Math.min(percentUsed, 100)}%` }}
              />
            </div>
          </div>
        ) : (
          <div>
            {disabled ? (
              <span className="text-xs text-muted-foreground">No budget set</span>
            ) : (
              <Button
                variant="outline"
                size="sm"
                onClick={() => openEditDialog(category)}
                className="h-7 text-xs"
              >
                Set Budget
              </Button>
            )}
          </div>
        )}
      </TableCell>
      <TableCell className="text-right">
        {category.notes ? (
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="cursor-help">
                  {formatCurrency(category.monthly_amount)}*
                </span>
              </TooltipTrigger>
              <TooltipContent>
                <p className="max-w-xs whitespace-pre-wrap">{category.notes}</p>
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        ) : (
          formatCurrency(category.monthly_amount)
        )}
      </TableCell>
      <TableCell className="text-right font-semibold">
        {editingBalanceId === category.id ? (
          <div className="flex items-center justify-end gap-1">
            <Input
              type="number"
              step="0.01"
              value={editingBalanceValue}
              onChange={(e) => setEditingBalanceValue(e.target.value)}
              className="w-28 h-8 text-right"
              autoFocus
              disabled={disabled}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  saveInlineBalance(category.id);
                } else if (e.key === 'Escape') {
                  cancelEditingBalance();
                }
              }}
            />
            <Button
              variant="ghost"
              size="sm"
              className="h-8 w-8 p-0"
              onClick={() => saveInlineBalance(category.id)}
              disabled={disabled}
            >
              <Check className="h-4 w-4 text-green-600" />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="h-8 w-8 p-0"
              onClick={cancelEditingBalance}
            >
              <X className="h-4 w-4 text-red-600" />
            </Button>
          </div>
        ) : (
          <span
            className={`${disabled ? 'cursor-default' : 'cursor-pointer hover:bg-muted'} px-2 py-1 rounded ${category.current_balance < 0 ? 'text-red-600' : ''}`}
            onClick={() => startEditingBalance(category)}
            title={disabled ? undefined : "Click to edit balance"}
          >
            {formatCurrency(category.current_balance)}
          </span>
        )}
      </TableCell>
      <TableCell className="text-right">
        {!isReorderMode && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm" className="h-8 w-8 p-0" disabled={disabled}>
                <MoreVertical className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => openEditDialog(category)} disabled={disabled}>
                <Edit className="mr-2 h-4 w-4" />
                Edit
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => handleDeleteCategory(category)} className="text-red-600" disabled={disabled}>
                <Trash2 className="mr-2 h-4 w-4" />
                Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </TableCell>
    </TableRow>
  );
}

interface CategoryCardProps {
  category: Category;
  spent: number;
  ytdSpent?: number;
  budget: number;
  remaining: number;
  percentUsed: number;
  editingBalanceId: number | null;
  editingBalanceValue: string;
  setEditingBalanceValue: (value: string) => void;
  startEditingBalance: (category: Category) => void;
  saveInlineBalance: (categoryId: number) => void;
  cancelEditingBalance: () => void;
  openEditDialog: (category: Category) => void;
  handleDeleteCategory: (category: Category) => void;
  getBudgetStatusColor: (percentUsed: number) => string;
  getProgressBarColor: (percentUsed: number) => string;
  disabled?: boolean;
}

function CategoryCard({
  category,
  spent,
  ytdSpent,
  budget,
  remaining,
  percentUsed,
  editingBalanceId,
  editingBalanceValue,
  setEditingBalanceValue,
  startEditingBalance,
  saveInlineBalance,
  cancelEditingBalance,
  openEditDialog,
  handleDeleteCategory,
  getBudgetStatusColor,
  getProgressBarColor,
  disabled = false,
}: CategoryCardProps) {
  return (
    <Card className="p-3">
      <div className="space-y-2">
        {/* Header: Category name and action button */}
        <div className="flex items-start justify-between gap-2">
          <a
            href={`/categories/${category.id}`}
            className="hover:underline cursor-pointer font-medium text-sm flex-1 min-w-0"
          >
            {category.name}
          </a>
          {!disabled && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="sm" className="h-7 w-7 p-0 shrink-0">
                  <MoreVertical className="h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={() => openEditDialog(category)} disabled={disabled}>
                  <Edit className="mr-2 h-4 w-4" />
                  Edit
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => handleDeleteCategory(category)} className="text-red-600" disabled={disabled}>
                  <Trash2 className="mr-2 h-4 w-4" />
                  Delete
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>

        {/* Budget Progress */}
        {category.category_type === 'accumulation' || category.category_type === 'target_balance' ? (
          <FundingProgressIndicator 
            category={category} 
            spent={spent}
            ytdSpent={category.category_type === 'accumulation' ? ytdSpent : undefined}
            showSpentForAccumulation={category.category_type === 'accumulation'}
          />
        ) : budget > 0 ? (
          <div className="space-y-1">
            <div className="flex justify-between text-xs">
              <span className={getBudgetStatusColor(percentUsed)}>
                {percentUsed.toFixed(0)}% used
              </span>
              <span className="text-muted-foreground">
                {formatCurrency(remaining)} left
              </span>
            </div>
            <div className="relative">
              <Progress
                value={Math.min(percentUsed, 100)}
                className="h-1.5"
              />
              <div
                className={`absolute top-0 left-0 h-1.5 rounded-full transition-all ${getProgressBarColor(percentUsed)}`}
                style={{ width: `${Math.min(percentUsed, 100)}%` }}
              />
            </div>
          </div>
        ) : (
          <div>
            {disabled ? (
              <span className="text-xs text-muted-foreground">No budget set</span>
            ) : (
              <Button
                variant="outline"
                size="sm"
                onClick={() => openEditDialog(category)}
                className="h-7 text-xs w-full"
              >
                Set Budget
              </Button>
            )}
          </div>
        )}

        {/* Monthly and Balance */}
        <div className="flex items-center justify-between gap-3 pt-1">
          <div className="flex-1">
            <div className="text-xs text-muted-foreground">Monthly</div>
            <div className="text-sm font-medium">
              {category.notes ? (
                <TooltipProvider>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span className="cursor-help">
                        {formatCurrency(category.monthly_amount)}*
                      </span>
                    </TooltipTrigger>
                    <TooltipContent>
                      <p className="max-w-xs whitespace-pre-wrap">{category.notes}</p>
                    </TooltipContent>
                  </Tooltip>
                </TooltipProvider>
              ) : (
                formatCurrency(category.monthly_amount)
              )}
            </div>
          </div>
          <div className="flex-1">
            <div className="text-xs text-muted-foreground">Balance</div>
            {editingBalanceId === category.id ? (
              <div className="flex items-center gap-1">
                <Input
                  type="number"
                  step="0.01"
                  value={editingBalanceValue}
                  onChange={(e) => setEditingBalanceValue(e.target.value)}
                  className="h-7 text-sm text-right"
                  autoFocus
                  disabled={disabled}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      saveInlineBalance(category.id);
                    } else if (e.key === 'Escape') {
                      cancelEditingBalance();
                    }
                  }}
                />
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 w-7 p-0"
                  onClick={() => saveInlineBalance(category.id)}
                  disabled={disabled}
                >
                  <Check className="h-3 w-3 text-green-600" />
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 w-7 p-0"
                  onClick={cancelEditingBalance}
                >
                  <X className="h-3 w-3 text-red-600" />
                </Button>
              </div>
            ) : (
              <div
                className={`text-sm font-semibold ${disabled ? 'cursor-default' : 'cursor-pointer hover:bg-muted px-1 py-0.5 rounded'} ${category.current_balance < 0 ? 'text-red-600' : ''}`}
                onClick={() => startEditingBalance(category)}
                title={disabled ? undefined : "Click to edit balance"}
              >
                {formatCurrency(category.current_balance)}
              </div>
            )}
          </div>
        </div>
      </div>
    </Card>
  );
}

export default function CategoryList({ categories, summary, onUpdate, onUpdateSummary, disabled = false, onEditDialogReady }: CategoryListProps) {
  // Feature flags
  const categoryTypesEnabled = useFeature('category_types');
  const prioritySystemEnabled = useFeature('priority_system');

  const [editingCategory, setEditingCategory] = useState<Category | null>(null);
  const [newName, setNewName] = useState('');
  const [newBalance, setNewBalance] = useState('');
  const [newMonthlyAmount, setNewMonthlyAmount] = useState('');
  const [newNotes, setNewNotes] = useState('');
  const [newIsSystem, setNewIsSystem] = useState(false);
  // New variable income fields
  const [newCategoryType, setNewCategoryType] = useState<'monthly_expense' | 'accumulation' | 'target_balance'>('monthly_expense');
  const [newPriority, setNewPriority] = useState(5);
  const [newMonthlyTarget, setNewMonthlyTarget] = useState('');
  const [newAnnualTarget, setNewAnnualTarget] = useState('');
  const [newTargetBalance, setNewTargetBalance] = useState('');
  const [isEditDialogOpen, setIsEditDialogOpen] = useState(false);
  const [isAddDialogOpen, setIsAddDialogOpen] = useState(false);

  // Inline editing state
  const [editingBalanceId, setEditingBalanceId] = useState<number | null>(null);
  const [editingBalanceValue, setEditingBalanceValue] = useState('');

  // Monthly spending state (month selector: which calendar month drives progress bars)
  const [budgetViewMonth, setBudgetViewMonth] = useState<string | null>(null);
  const [monthlySpending, setMonthlySpending] = useState<Record<number, number>>({});
  const [ytdSpending, setYtdSpending] = useState<Record<number, number>>({});
  const [loadingSpending, setLoadingSpending] = useState(true);

  const calendarMonthKey = monthKeyFromDate(new Date());
  const isViewingCurrentCalendarMonth = budgetViewMonth === calendarMonthKey;
  const canGoToNextMonth =
    budgetViewMonth !== null && budgetViewMonth < calendarMonthKey;

  useEffect(() => {
    setBudgetViewMonth(resolveBudgetViewMonthOnMount());
  }, []);

  const goToMonth = (ym: string) => {
    persistBudgetViewMonthChoice(ym);
    setBudgetViewMonth(ym);
  };

  const goToPreviousMonth = () => {
    if (!budgetViewMonth) return;
    goToMonth(previousMonthKey(budgetViewMonth));
  };

  const goToNextMonth = () => {
    if (!budgetViewMonth || !canGoToNextMonth) return;
    const n = nextMonthKey(budgetViewMonth);
    if (n <= calendarMonthKey) goToMonth(n);
  };

  const goToThisCalendarMonth = () => {
    goToMonth(calendarMonthKey);
  };

  // Delete confirmation dialog state
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [categoryToDelete, setCategoryToDelete] = useState<Category | null>(null);

  // Reorder mode state
  const [isReorderMode, setIsReorderMode] = useState(false);
  const [reorderedCategories, setReorderedCategories] = useState<Category[]>([]);
  const [isSaving, setIsSaving] = useState(false);

  // Fetch monthly (for selected budget month) and YTD spending when month or categories change
  useEffect(() => {
    if (budgetViewMonth === null) return;

    const fetchSpending = async () => {
      try {
        setLoadingSpending(true);
        const monthParam = encodeURIComponent(budgetViewMonth);
        const [monthlyResponse, ytdResponse] = await Promise.all([
          fetch(`/api/categories/monthly-spending?month=${monthParam}`),
          fetch('/api/categories/ytd-spending'),
        ]);

        if (!monthlyResponse.ok) throw new Error('Failed to fetch monthly spending');
        if (!ytdResponse.ok) throw new Error('Failed to fetch YTD spending');

        const monthlyData = await monthlyResponse.json();
        const ytdData = await ytdResponse.json();

        setMonthlySpending(monthlyData);
        setYtdSpending(ytdData);
      } catch (error) {
        console.error('Error fetching spending:', error);
      } finally {
        setLoadingSpending(false);
      }
    };

    fetchSpending();
  }, [categories, budgetViewMonth]);

  // Filter out system categories (like Transfer) and buffer category from envelope display
  // Include goal categories in envelope list (they work like envelopes)
  // Note: Buffer category still counts in totals, just doesn't show in the list
  const envelopeCategories = categories.filter(cat => !cat.is_system && !cat.is_buffer);

  const totalMonthly = envelopeCategories.reduce((sum, cat) => sum + cat.monthly_amount, 0);
  const totalCurrent = envelopeCategories.reduce((sum, cat) => sum + cat.current_balance, 0);
  const hasNegativeBalance = envelopeCategories.some(cat => cat.current_balance < 0);

  // Helper function to get budget status color
  const getBudgetStatusColor = (percentUsed: number) => {
    if (percentUsed >= 100) return 'text-red-600'; // Critical (over budget)
    if (percentUsed >= 90) return 'text-red-500'; // Red (90-100%)
    if (percentUsed >= 70) return 'text-yellow-600'; // Yellow (70-90%)
    return 'text-green-600'; // Green (<70%)
  };

  // Helper function to get progress bar color
  const getProgressBarColor = (percentUsed: number) => {
    if (percentUsed >= 100) return 'bg-red-600'; // Critical
    if (percentUsed >= 90) return 'bg-red-500'; // Red
    if (percentUsed >= 70) return 'bg-yellow-500'; // Yellow
    return 'bg-green-600'; // Green
  };

  const handleUpdateCategory = async () => {
    if (!editingCategory) return;

    // Optimistic update
    const monthlyTargetValue = newMonthlyTarget ? parseFloat(newMonthlyTarget) : undefined;
    const annualTargetValue = newAnnualTarget ? parseFloat(newAnnualTarget) : undefined;
    const targetBalanceValue = newTargetBalance ? parseFloat(newTargetBalance) : undefined;
    
    const updatedCategory: Category = {
      ...editingCategory,
      name: newName,
      monthly_amount: parseFloat(newMonthlyAmount) || 0,
      current_balance: parseFloat(newBalance),
      notes: newNotes || null,
      is_system: newIsSystem,
      category_type: newCategoryType,
      priority: newPriority,
      monthly_target: monthlyTargetValue && !isNaN(monthlyTargetValue) ? monthlyTargetValue : undefined,
      annual_target: annualTargetValue && !isNaN(annualTargetValue) ? annualTargetValue : undefined,
      target_balance: targetBalanceValue && !isNaN(targetBalanceValue) ? targetBalanceValue : undefined,
    };
    const updatedCategories = categories.map(cat => 
      cat.id === editingCategory.id ? updatedCategory : cat
    );
    onUpdate(updatedCategories);
    setIsEditDialogOpen(false);
    resetFormFields();

    try {
      const response = await fetch(`/api/categories/${editingCategory.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: newName,
          monthly_amount: parseFloat(newMonthlyAmount) || 0,
          current_balance: parseFloat(newBalance),
          notes: newNotes || null,
          is_system: newIsSystem,
          category_type: newCategoryType,
          priority: newPriority,
          monthly_target: monthlyTargetValue && !isNaN(monthlyTargetValue) ? monthlyTargetValue : null,
          annual_target: annualTargetValue && !isNaN(annualTargetValue) ? annualTargetValue : null,
          target_balance: targetBalanceValue && !isNaN(targetBalanceValue) ? targetBalanceValue : null,
        }),
      });

      if (!response.ok) {
        const errorMessage = await handleApiError(response, 'Failed to update category');
        throw new Error(errorMessage || 'Failed to update category');
      }

      if (onUpdateSummary) onUpdateSummary();
    } catch (error) {
      // Revert on error
      onUpdate(categories);
      setIsEditDialogOpen(true);
      setEditingCategory(editingCategory);
      setNewName(newName);
      setNewMonthlyAmount(newMonthlyAmount);
      setNewBalance(newBalance);
      setNewNotes(newNotes);
      setNewIsSystem(newIsSystem);
      setNewCategoryType(newCategoryType);
      setNewPriority(newPriority);
      setNewMonthlyTarget(newMonthlyTarget);
      setNewAnnualTarget(newAnnualTarget);
      setNewTargetBalance(newTargetBalance);
      console.error('Error updating category:', error);
      // Error toast already shown by handleApiError
    }
  };

  const handleAddCategory = async () => {
    if (!newName.trim()) {
      alert('Please enter a category name');
      return;
    }

    const monthlyTargetValue = newMonthlyTarget ? parseFloat(newMonthlyTarget) : undefined;
    const annualTargetValue = newAnnualTarget ? parseFloat(newAnnualTarget) : undefined;
    const targetBalanceValue = newTargetBalance ? parseFloat(newTargetBalance) : undefined;

    try {
      const response = await fetch('/api/categories', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: newName,
          monthly_amount: parseFloat(newMonthlyAmount) || 0,
          current_balance: parseFloat(newBalance) || 0,
          notes: newNotes || null,
          is_system: newIsSystem,
          category_type: newCategoryType,
          priority: newPriority,
          monthly_target: monthlyTargetValue && !isNaN(monthlyTargetValue) ? monthlyTargetValue : null,
          annual_target: annualTargetValue && !isNaN(annualTargetValue) ? annualTargetValue : null,
          target_balance: targetBalanceValue && !isNaN(targetBalanceValue) ? targetBalanceValue : null,
        }),
      });

      if (!response.ok) {
        const errorMessage = await handleApiError(response, 'Failed to add category');
        throw new Error(errorMessage || 'Failed to add category');
      }

      const newCategory = await response.json();
      const updatedCategories = [...categories, newCategory];
      onUpdate(updatedCategories);
      if (onUpdateSummary) onUpdateSummary();

      setIsAddDialogOpen(false);
      resetFormFields();
    } catch (error) {
      console.error('Error adding category:', error);
      // Error toast already shown by handleApiError
    }
  };

  const resetFormFields = () => {
    setEditingCategory(null);
    setNewName('');
    setNewMonthlyAmount('');
    setNewBalance('');
    setNewNotes('');
    setNewIsSystem(false);
    setNewCategoryType('monthly_expense');
    setNewPriority(5);
    setNewMonthlyTarget('');
    setNewAnnualTarget('');
    setNewTargetBalance('');
  };

  const handleDeleteCategory = (category: Category) => {
    if (category.is_system) {
      toast.error('System categories cannot be deleted.');
      return;
    }
    setCategoryToDelete(category);
    setDeleteDialogOpen(true);
  };

  const confirmDeleteCategory = async () => {
    if (!categoryToDelete) return;

    // Optimistic update
    const updatedCategories = categories.filter(cat => cat.id !== categoryToDelete.id);
    onUpdate(updatedCategories);

    try {
      const response = await fetch(`/api/categories/${categoryToDelete.id}`, {
        method: 'DELETE',
      });
      if (!response.ok) {
        const errorMessage = await handleApiError(response, 'Failed to delete category');
        throw new Error(errorMessage || 'Failed to delete category');
      }
      toast.success('Category deleted');
      if (onUpdateSummary) onUpdateSummary();
      setDeleteDialogOpen(false);
      setCategoryToDelete(null);
    } catch (error) {
      // Revert on error
      onUpdate(categories);
      console.error('Error deleting category:', error);
      // Error toast already shown by handleApiError
    }
  };

  const openEditDialog = (category: Category) => {
    if (!category) {
      console.error('openEditDialog called with null or undefined category');
      return;
    }
    setEditingCategory(category);
    setNewName(category.name);
    setNewMonthlyAmount(category.monthly_amount.toString());
    setNewBalance(category.current_balance.toString());
    setNewNotes(category.notes || '');
    setNewIsSystem(category.is_system);
    setNewCategoryType(category.category_type || 'monthly_expense');
    setNewPriority(category.priority || 5);
    setNewMonthlyTarget(category.monthly_target?.toString() || '');
    setNewAnnualTarget(category.annual_target?.toString() || '');
    setNewTargetBalance(category.target_balance?.toString() || '');
    setIsEditDialogOpen(true);
  };

  // Expose openEditDialog to parent component
  useEffect(() => {
    if (!onEditDialogReady) return;
    
    // Only expose the function if we have categories loaded
    if (categories.length === 0) {
      return;
    }

    // Create a stable reference to the current categories
    const currentCategories = categories;

    // Wrap in a function that validates the category before calling
    const wrappedOpenEditDialog = (category: Category | null | undefined) => {
      // Silently handle null/undefined - this is expected in some cases
      if (!category) {
        return;
      }
      // Double-check category exists in our list using the captured categories
      const categoryExists = currentCategories.some(c => c.id === category.id);
      if (!categoryExists) {
        return;
      }
      openEditDialog(category);
    };
    
    // Defer setting the function to avoid React calling it during state update
    const timeoutId = setTimeout(() => {
      onEditDialogReady(wrappedOpenEditDialog);
    }, 0);
    
    return () => clearTimeout(timeoutId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onEditDialogReady, categories.length]);

  const openAddDialog = () => {
    resetFormFields();
    setNewBalance('0');
    setIsAddDialogOpen(true);
  };

  // Inline balance editing handlers
  const startEditingBalance = (category: Category) => {
    if (disabled) return;
    setEditingBalanceId(category.id);
    setEditingBalanceValue(category.current_balance.toString());
  };

  const cancelEditingBalance = () => {
    setEditingBalanceId(null);
    setEditingBalanceValue('');
  };

  const saveInlineBalance = async (categoryId: number) => {
    const newBalance = parseFloat(editingBalanceValue) || 0;
    
    // Optimistic update
    const updatedCategories = categories.map(cat => 
      cat.id === categoryId ? { ...cat, current_balance: newBalance } : cat
    );
    onUpdate(updatedCategories);
    setEditingBalanceId(null);
    setEditingBalanceValue('');

    try {
      const response = await fetch(`/api/categories/${categoryId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          current_balance: newBalance,
        }),
      });

      if (!response.ok) {
        const errorMessage = await handleApiError(response, 'Failed to update balance');
        throw new Error(errorMessage || 'Failed to update balance');
      }

      toast.success('Balance updated');
      if (onUpdateSummary) onUpdateSummary();
    } catch (error) {
      // Revert on error
      onUpdate(categories);
      setEditingBalanceId(categoryId);
      setEditingBalanceValue(newBalance.toString());
      console.error('Error updating balance:', error);
      // Error toast already shown by handleApiError
    }
  };

  // Drag and drop sensors
  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

  // Handle reorder mode
  const handleEnterReorderMode = () => {
    setIsReorderMode(true);
    setReorderedCategories([...envelopeCategories]);
  };

  const handleCancelReorder = () => {
    setIsReorderMode(false);
    setReorderedCategories([]);
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;

    if (over && active.id !== over.id) {
      setReorderedCategories((items) => {
        const oldIndex = items.findIndex((item) => item.id === active.id);
        const newIndex = items.findIndex((item) => item.id === over.id);
        return arrayMove(items, oldIndex, newIndex);
      });
    }
  };

  const handleSaveReorder = async () => {
    try {
      setIsSaving(true);

      // Optimistic update
      const updatedCategories = reorderedCategories.map((category, index) => ({
        ...category,
        sort_order: index,
      }));
      onUpdate(updatedCategories);

      // Create array of category IDs with new sort_order
      const categoryOrders = reorderedCategories.map((category, index) => ({
        id: category.id,
        sort_order: index,
      }));

      const response = await fetch('/api/categories/reorder', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ categoryOrders }),
      });

      if (!response.ok) {
        const errorMessage = await handleApiError(response, 'Failed to save category order');
        throw new Error(errorMessage || 'Failed to save category order');
      }

      toast.success('Category order saved');
      setIsReorderMode(false);
      setReorderedCategories([]);
    } catch (error) {
      // Revert on error
      onUpdate(categories);
      console.error('Error saving category order:', error);
      // Error toast already shown by handleApiError
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <>
      <div className="flex flex-col h-full">
        {budgetViewMonth && !isViewingCurrentCalendarMonth && (
          <Alert className="mb-3 bg-blue-50 dark:bg-blue-950 border-blue-200 dark:border-blue-800">
            <AlertDescription className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between text-blue-900 dark:text-blue-100">
              <span>
                Figures below reflect spending dated in{' '}
                <span className="font-medium">{formatBudgetMonthLabel(budgetViewMonth)}</span>.
                Switch to {formatBudgetMonthLabel(calendarMonthKey)} when you want this month&apos;s
                progress.
              </span>
              <Button
                type="button"
                size="sm"
                variant="default"
                className="shrink-0 w-full sm:w-auto"
                onClick={goToThisCalendarMonth}
              >
                View {formatBudgetMonthLabel(calendarMonthKey)}
              </Button>
            </AlertDescription>
          </Alert>
        )}

        {budgetViewMonth && (
          <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm text-muted-foreground">Spending for</span>
              <div className="flex items-center gap-1">
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="h-8 w-8"
                  onClick={goToPreviousMonth}
                  aria-label="Previous month"
                >
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                <span className="text-sm font-medium tabular-nums min-w-[9rem] text-center">
                  {formatBudgetMonthLabel(budgetViewMonth)}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="h-8 w-8"
                  onClick={goToNextMonth}
                  disabled={!canGoToNextMonth}
                  aria-label="Next month"
                >
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
              {!isViewingCurrentCalendarMonth && (
                <Button type="button" variant="secondary" size="sm" onClick={goToThisCalendarMonth}>
                  This month
                </Button>
              )}
            </div>
          </div>
        )}

        {/* Action Buttons */}
        <div className="mb-3 flex gap-2 justify-between">
          <Button onClick={openAddDialog} size="sm" disabled={isReorderMode || disabled}>
            Add Category
          </Button>

          {/* Reorder buttons - only show on desktop */}
          <div className="hidden md:block">
            {!isReorderMode ? (
              <Button
                onClick={handleEnterReorderMode}
                size="sm"
                variant="outline"
                disabled={envelopeCategories.length <= 1 || disabled}
              >
                <GripVertical className="mr-2 h-4 w-4" />
                Reorder
              </Button>
            ) : (
              <div className="flex gap-2">
                <Button
                  onClick={handleSaveReorder}
                  size="sm"
                  disabled={isSaving || disabled}
                >
                  <Save className="mr-2 h-4 w-4" />
                  {isSaving ? 'Saving...' : 'Save'}
                </Button>
                <Button
                  onClick={handleCancelReorder}
                  size="sm"
                  variant="outline"
                  disabled={isSaving}
                >
                  <X className="mr-2 h-4 w-4" />
                  Cancel
                </Button>
              </div>
            )}
          </div>
        </div>

        {/* Scrollable categories section */}
        <div className="flex-1 overflow-y-auto min-h-[120px]">
          {budgetViewMonth === null || loadingSpending ? (
            <div className="flex justify-center py-12">
              <LoadingSpinner />
            </div>
          ) : (
            <>
          {/* Mobile Card View */}
          <div className="md:hidden space-y-2">
            {(isReorderMode ? reorderedCategories : envelopeCategories).map((category) => {
              const spent = monthlySpending[category.id] || 0;
              const ytdSpent = ytdSpending[category.id] || 0;
              const budget = category.monthly_amount;
              const remaining = budget - spent;
              const percentUsed = budget > 0 ? (spent / budget) * 100 : 0;

              return (
                <CategoryCard
                  key={category.id}
                  category={category}
                  spent={spent}
                  ytdSpent={ytdSpent}
                  budget={budget}
                  remaining={remaining}
                  percentUsed={percentUsed}
                  editingBalanceId={editingBalanceId}
                  editingBalanceValue={editingBalanceValue}
                  setEditingBalanceValue={setEditingBalanceValue}
                  startEditingBalance={startEditingBalance}
                  saveInlineBalance={saveInlineBalance}
                  cancelEditingBalance={cancelEditingBalance}
                  openEditDialog={openEditDialog}
                  handleDeleteCategory={handleDeleteCategory}
                  getBudgetStatusColor={getBudgetStatusColor}
                  getProgressBarColor={getProgressBarColor}
                  disabled={disabled}
                />
              );
            })}
          </div>

          {/* Desktop Table View */}
          <div className="hidden md:block">
            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              onDragEnd={handleDragEnd}
            >
              <SortableContext
                items={(isReorderMode ? reorderedCategories : envelopeCategories).map(c => c.id)}
                strategy={verticalListSortingStrategy}
                disabled={!isReorderMode}
              >
                <Table>
                  <TableHeader className="sticky top-0 bg-background z-10">
                    <TableRow>
                      {isReorderMode && <TableHead className="w-[10%]"></TableHead>}
                      <TableHead className={isReorderMode ? "w-[25%]" : "w-[30%]"}>Category</TableHead>
                      <TableHead className={isReorderMode ? "w-[25%]" : "w-[30%]"}>Budget Progress</TableHead>
                      <TableHead className="text-right w-[15%]">Monthly</TableHead>
                      <TableHead className="text-right w-[15%]">Balance</TableHead>
                      <TableHead className="text-right w-[10%]">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(isReorderMode ? reorderedCategories : envelopeCategories).map((category) => {
                      const spent = monthlySpending[category.id] || 0;
                      const ytdSpent = ytdSpending[category.id] || 0;
                      const budget = category.monthly_amount;
                      const remaining = budget - spent;
                      const percentUsed = budget > 0 ? (spent / budget) * 100 : 0;

                      return (
                        <SortableRow
                          key={category.id}
                          category={category}
                          spent={spent}
                          ytdSpent={ytdSpent}
                          budget={budget}
                          remaining={remaining}
                          percentUsed={percentUsed}
                          isReorderMode={isReorderMode}
                          editingBalanceId={editingBalanceId}
                          editingBalanceValue={editingBalanceValue}
                          setEditingBalanceValue={setEditingBalanceValue}
                          startEditingBalance={startEditingBalance}
                          saveInlineBalance={saveInlineBalance}
                          cancelEditingBalance={cancelEditingBalance}
                          openEditDialog={openEditDialog}
                          handleDeleteCategory={handleDeleteCategory}
                          getBudgetStatusColor={getBudgetStatusColor}
                          getProgressBarColor={getProgressBarColor}
                          disabled={disabled}
                        />
                      );
                    })}
                  </TableBody>
                </Table>
              </SortableContext>
            </DndContext>
          </div>
            </>
          )}
        </div>

        {/* Fixed totals row at bottom */}
        <div className="border-t bg-muted/50">
          {/* Mobile Totals View */}
          <div className="md:hidden p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold">Total Budget</span>
              <span className={`text-sm font-bold ${summary && totalMonthly > summary.monthly_net_income ? 'text-red-600' : ''}`}>
                {formatCurrency(totalMonthly)}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold">Total Balance</span>
              <span className={`text-sm font-bold ${hasNegativeBalance ? 'text-red-600' : ''}`}>
                {formatCurrency(totalCurrent)}
              </span>
            </div>
            {summary && (
              <div className="flex items-center justify-between pt-1 border-t">
                <span className="text-xs text-muted-foreground">Available to be budgeted</span>
                <span className={`text-sm font-semibold ${summary.monthly_net_income - totalMonthly < 0 ? 'text-red-600' : 'text-green-600'}`}>
                  {formatCurrency(summary.monthly_net_income)}
                </span>
              </div>
            )}
          </div>

          {/* Desktop Totals View */}
          <div className="hidden md:block">
            <Table>
              <TableBody>
                <TableRow className="font-bold">
                  {isReorderMode && <TableCell className="w-[10%]"></TableCell>}
                  <TableCell className={isReorderMode ? "w-[25%]" : "w-[30%]"}>Total Budget</TableCell>
                  <TableCell className={isReorderMode ? "w-[25%]" : "w-[30%]"}></TableCell>
                  <TableCell className={`text-right w-[15%] ${summary && totalMonthly > summary.monthly_net_income ? 'text-red-600' : ''}`}>
                    {formatCurrency(totalMonthly)}
                  </TableCell>
                  <TableCell className={`text-right w-[15%] ${hasNegativeBalance ? 'text-red-600' : ''}`}>
                    {formatCurrency(totalCurrent)}
                  </TableCell>
                  <TableCell className="text-right w-[10%]"></TableCell>
                </TableRow>
                {summary && (
                  <TableRow className="font-medium text-muted-foreground">
                    {isReorderMode && <TableCell className="w-[10%]"></TableCell>}
                    <TableCell className={isReorderMode ? "w-[25%]" : "w-[30%]"}>Available to be budgeted</TableCell>
                    <TableCell className={isReorderMode ? "w-[25%]" : "w-[30%]"}></TableCell>
                    <TableCell className={`text-right w-[15%] ${summary.monthly_net_income - totalMonthly < 0 ? 'text-red-600' : 'text-green-600'}`}>
                      {formatCurrency(summary.monthly_net_income)}
                    </TableCell>
                    <TableCell className="text-right w-[15%]"></TableCell>
                    <TableCell className="text-right w-[10%]"></TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </div>
      </div>

      {/* Edit Category Dialog */}
      <Dialog open={isEditDialogOpen} onOpenChange={setIsEditDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit Category</DialogTitle>
            <DialogDescription>
              Update the category details and settings.
            </DialogDescription>
          </DialogHeader>
          <div 
            className="space-y-4 pt-4"
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && e.target instanceof HTMLTextAreaElement === false) {
                e.preventDefault();
                if (newName.trim()) {
                  handleUpdateCategory();
                }
              }
            }}
          >
            <div>
              <label className="text-sm font-medium">Category Name</label>
              <Input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Category name"
              />
            </div>

            {/* Category Type - Move to position 2, only show if feature enabled */}
            {categoryTypesEnabled && (
              <div>
                <div className="flex items-center gap-2 mb-2">
                  <label className="text-sm font-medium">Category Type</label>
                  <HelpTooltip content="Choose how this category behaves: Monthly Expense (regular spending), Accumulation (save for periodic expenses), or Target Balance (build a buffer)." />
                </div>
                <Select value={newCategoryType} onValueChange={(value: any) => setNewCategoryType(value)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="monthly_expense">Monthly Expense</SelectItem>
                    <SelectItem value="accumulation">Accumulation</SelectItem>
                    <SelectItem value="target_balance">Target Balance</SelectItem>
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground mt-1">
                  {newCategoryType === 'monthly_expense' && 'Regular monthly spending (e.g., groceries, gas)'}
                  {newCategoryType === 'accumulation' && 'Save for periodic expenses (e.g., annual insurance)'}
                  {newCategoryType === 'target_balance' && 'Build and maintain a buffer (e.g., emergency fund)'}
                </p>
              </div>
            )}

            {/* Type-specific fields */}
            {categoryTypesEnabled && newCategoryType === 'monthly_expense' && (
              <div>
                <div className="flex items-center gap-2 mb-2">
                  <label className="text-sm font-medium">Monthly Budget</label>
                  <HelpTooltip content="How much you plan to spend each month." />
                </div>
                <Input
                  type="number"
                  step="0.01"
                  value={newMonthlyAmount}
                  onChange={(e) => setNewMonthlyAmount(e.target.value)}
                  placeholder="0.00"
                />
              </div>
            )}

            {categoryTypesEnabled && newCategoryType === 'accumulation' && (
              <>
                <div>
                  <div className="flex items-center gap-2 mb-2">
                    <label className="text-sm font-medium">Annual Target</label>
                    <HelpTooltip content="Total amount needed per year (e.g., annual insurance premium)." />
                  </div>
                  <Input
                    type="number"
                    step="0.01"
                    value={newAnnualTarget}
                    onChange={(e) => {
                      setNewAnnualTarget(e.target.value);
                      // Auto-calculate monthly amount
                      const annual = parseFloat(e.target.value);
                      if (!isNaN(annual) && annual > 0) {
                        setNewMonthlyAmount((annual / 12).toFixed(2));
                      } else {
                        setNewMonthlyAmount('');
                      }
                    }}
                    placeholder="0.00"
                  />
                </div>
                <div>
                  <div className="flex items-center gap-2 mb-2">
                    <label className="text-sm font-medium">Monthly Budget</label>
                    <HelpTooltip content="Auto-calculated: Annual Target ÷ 12 months" />
                  </div>
                  <Input
                    type="number"
                    step="0.01"
                    value={newMonthlyAmount}
                    disabled
                    placeholder="0.00"
                    className="bg-muted"
                  />
                  <p className="text-xs text-muted-foreground mt-1">
                    Auto-calculated from annual target
                  </p>
                </div>
              </>
            )}

            {categoryTypesEnabled && newCategoryType === 'target_balance' && (
              <>
                <div>
                  <div className="flex items-center gap-2 mb-2">
                    <label className="text-sm font-medium">Target Balance</label>
                    <HelpTooltip content="Goal balance to reach (e.g., $10,000 emergency fund)." />
                  </div>
                  <Input
                    type="number"
                    step="0.01"
                    value={newTargetBalance}
                    onChange={(e) => setNewTargetBalance(e.target.value)}
                    placeholder="0.00"
                  />
                </div>
                <div>
                  <div className="flex items-center gap-2 mb-2">
                    <label className="text-sm font-medium">Monthly Allocation Target</label>
                    <HelpTooltip content="How much you want to allocate to this category each month (used by 'Use Monthly Amounts' button). Set to $0 if you don't want automatic allocation." />
                  </div>
                  <Input
                    type="number"
                    step="0.01"
                    value={newMonthlyAmount}
                    onChange={(e) => setNewMonthlyAmount(e.target.value)}
                    placeholder="0.00"
                  />
                </div>
              </>
            )}

            {/* Show Monthly Budget Amount for non-category-types users */}
            {!categoryTypesEnabled && (
              <div>
                <label className="text-sm font-medium">Monthly Budget Amount</label>
                <Input
                  type="number"
                  step="0.01"
                  value={newMonthlyAmount}
                  onChange={(e) => setNewMonthlyAmount(e.target.value)}
                  placeholder="0.00"
                />
                <p className="text-xs text-muted-foreground mt-1">
                  Used by "Use Monthly Amounts" button when allocating to envelopes
                </p>
              </div>
            )}

            <div>
              <label className="text-sm font-medium">Current Balance</label>
              <Input
                type="number"
                step="0.01"
                value={newBalance}
                onChange={(e) => setNewBalance(e.target.value)}
                placeholder="0.00"
              />
            </div>

            {/* Priority - Only show if feature enabled */}
            {prioritySystemEnabled && (
              <div>
                <div className="flex items-center gap-2 mb-2">
                  <label className="text-sm font-medium">Priority: {newPriority}</label>
                  <HelpTooltip content="Set funding priority (1 = highest, 10 = lowest). Used by Smart Allocation to fund categories in order of importance." />
                </div>
                <Slider
                  value={[newPriority]}
                  onValueChange={(value) => setNewPriority(value[0])}
                  min={1}
                  max={10}
                  step={1}
                  className="w-full"
                />
                <div className="flex justify-between text-xs text-muted-foreground mt-1">
                  <span>Highest (1)</span>
                  <span>Lowest (10)</span>
                </div>
              </div>
            )}

            <div>
              <label className="text-sm font-medium">Notes</label>
              <textarea
                className="flex min-h-[80px] w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                value={newNotes}
                onChange={(e) => setNewNotes(e.target.value)}
                placeholder="e.g., car repairs = 900 for tires for 4 cars over 4 years, 60 for oil changes for 3 cars 3x per year, 100 for other repairs all /12 months"
              />
              <p className="text-xs text-muted-foreground mt-1">
                Optional notes to track budget formulas or other information
              </p>
            </div>

            <div className="flex items-center space-x-2">
              <Checkbox
                id="edit-is-system"
                checked={newIsSystem}
                onCheckedChange={(checked) => setNewIsSystem(checked === true)}
              />
              <label
                htmlFor="edit-is-system"
                className="text-sm font-medium leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70"
              >
                System Category (hidden from envelope list, available in dropdowns)
              </label>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setIsEditDialogOpen(false)}>
                Cancel
              </Button>
              <Button onClick={handleUpdateCategory}>Save</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Add Category Dialog */}
      <Dialog open={isAddDialogOpen} onOpenChange={setIsAddDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add New Category</DialogTitle>
            <DialogDescription>
              Create a new budget category to track your spending.
            </DialogDescription>
          </DialogHeader>
          <div 
            className="space-y-4 pt-4"
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && e.target instanceof HTMLTextAreaElement === false) {
                e.preventDefault();
                if (newName.trim()) {
                  handleAddCategory();
                }
              }
            }}
          >
            <div>
              <label className="text-sm font-medium">Category Name</label>
              <Input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="e.g., Groceries"
              />
            </div>

            {/* Category Type - Move to position 2, only show if feature enabled */}
            {categoryTypesEnabled && (
              <div>
                <div className="flex items-center gap-2 mb-2">
                  <label className="text-sm font-medium">Category Type</label>
                  <HelpTooltip content="Choose how this category behaves: Monthly Expense (regular spending), Accumulation (save for periodic expenses), or Target Balance (build a buffer)." />
                </div>
                <Select value={newCategoryType} onValueChange={(value: any) => setNewCategoryType(value)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="monthly_expense">Monthly Expense</SelectItem>
                    <SelectItem value="accumulation">Accumulation</SelectItem>
                    <SelectItem value="target_balance">Target Balance</SelectItem>
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground mt-1">
                  {newCategoryType === 'monthly_expense' && 'Regular monthly spending (e.g., groceries, gas)'}
                  {newCategoryType === 'accumulation' && 'Save for periodic expenses (e.g., annual insurance)'}
                  {newCategoryType === 'target_balance' && 'Build and maintain a buffer (e.g., emergency fund)'}
                </p>
              </div>
            )}

            {/* Type-specific fields */}
            {categoryTypesEnabled && newCategoryType === 'monthly_expense' && (
              <div>
                <div className="flex items-center gap-2 mb-2">
                  <label className="text-sm font-medium">Monthly Budget</label>
                  <HelpTooltip content="How much you plan to spend each month." />
                </div>
                <Input
                  type="number"
                  step="0.01"
                  value={newMonthlyAmount}
                  onChange={(e) => setNewMonthlyAmount(e.target.value)}
                  placeholder="0.00"
                />
              </div>
            )}

            {categoryTypesEnabled && newCategoryType === 'accumulation' && (
              <>
                <div>
                  <div className="flex items-center gap-2 mb-2">
                    <label className="text-sm font-medium">Annual Target</label>
                    <HelpTooltip content="Total amount needed per year (e.g., annual insurance premium)." />
                  </div>
                  <Input
                    type="number"
                    step="0.01"
                    value={newAnnualTarget}
                    onChange={(e) => {
                      setNewAnnualTarget(e.target.value);
                      // Auto-calculate monthly amount
                      const annual = parseFloat(e.target.value);
                      if (!isNaN(annual) && annual > 0) {
                        setNewMonthlyAmount((annual / 12).toFixed(2));
                      } else {
                        setNewMonthlyAmount('');
                      }
                    }}
                    placeholder="0.00"
                  />
                </div>
                <div>
                  <div className="flex items-center gap-2 mb-2">
                    <label className="text-sm font-medium">Monthly Budget</label>
                    <HelpTooltip content="Auto-calculated: Annual Target ÷ 12 months" />
                  </div>
                  <Input
                    type="number"
                    step="0.01"
                    value={newMonthlyAmount}
                    disabled
                    placeholder="0.00"
                    className="bg-muted"
                  />
                  <p className="text-xs text-muted-foreground mt-1">
                    Auto-calculated from annual target
                  </p>
                </div>
              </>
            )}

            {categoryTypesEnabled && newCategoryType === 'target_balance' && (
              <>
                <div>
                  <div className="flex items-center gap-2 mb-2">
                    <label className="text-sm font-medium">Target Balance</label>
                    <HelpTooltip content="Goal balance to reach (e.g., $10,000 emergency fund)." />
                  </div>
                  <Input
                    type="number"
                    step="0.01"
                    value={newTargetBalance}
                    onChange={(e) => setNewTargetBalance(e.target.value)}
                    placeholder="0.00"
                  />
                </div>
                <div>
                  <div className="flex items-center gap-2 mb-2">
                    <label className="text-sm font-medium">Monthly Allocation Target</label>
                    <HelpTooltip content="How much you want to allocate to this category each month (used by 'Use Monthly Amounts' button). Set to $0 if you don't want automatic allocation." />
                  </div>
                  <Input
                    type="number"
                    step="0.01"
                    value={newMonthlyAmount}
                    onChange={(e) => setNewMonthlyAmount(e.target.value)}
                    placeholder="0.00"
                  />
                </div>
              </>
            )}

            {/* Show Monthly Budget Amount for non-category-types users */}
            {!categoryTypesEnabled && (
              <div>
                <label className="text-sm font-medium">Monthly Budget Amount</label>
                <Input
                  type="number"
                  step="0.01"
                  value={newMonthlyAmount}
                  onChange={(e) => setNewMonthlyAmount(e.target.value)}
                  placeholder="0.00"
                />
                <p className="text-xs text-muted-foreground mt-1">
                  Used by "Use Monthly Amounts" button when allocating to envelopes
                </p>
              </div>
            )}

            <div>
              <label className="text-sm font-medium">Starting Balance</label>
              <Input
                type="number"
                step="0.01"
                value={newBalance}
                onChange={(e) => setNewBalance(e.target.value)}
                placeholder="0.00"
              />
            </div>

            {/* Priority - Only show if feature enabled */}
            {prioritySystemEnabled && (
              <div>
                <div className="flex items-center gap-2 mb-2">
                  <label className="text-sm font-medium">Priority: {newPriority}</label>
                  <HelpTooltip content="Set funding priority (1 = highest, 10 = lowest). Used by Smart Allocation to fund categories in order of importance." />
                </div>
                <Slider
                  value={[newPriority]}
                  onValueChange={(value) => setNewPriority(value[0])}
                  min={1}
                  max={10}
                  step={1}
                  className="w-full"
                />
                <div className="flex justify-between text-xs text-muted-foreground mt-1">
                  <span>Highest (1)</span>
                  <span>Lowest (10)</span>
                </div>
              </div>
            )}

            <div>
              <label className="text-sm font-medium">Notes</label>
              <textarea
                className="flex min-h-[80px] w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                value={newNotes}
                onChange={(e) => setNewNotes(e.target.value)}
                placeholder="e.g., car repairs = 900 for tires for 4 cars over 4 years, 60 for oil changes for 3 cars 3x per year, 100 for other repairs all /12 months"
              />
              <p className="text-xs text-muted-foreground mt-1">
                Optional notes to track budget formulas or other information
              </p>
            </div>

            <div className="flex items-center space-x-2">
              <Checkbox
                id="add-is-system"
                checked={newIsSystem}
                onCheckedChange={(checked) => setNewIsSystem(checked === true)}
              />
              <label
                htmlFor="add-is-system"
                className="text-sm font-medium leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70"
              >
                System Category (hidden from envelope list, available in dropdowns)
              </label>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setIsAddDialogOpen(false)}>
                Cancel
              </Button>
              <Button onClick={handleAddCategory}>Add Category</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Delete Category Confirmation Dialog */}
      <AlertDialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Category?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div>
                Are you sure you want to delete <strong>"{categoryToDelete?.name}"</strong>?
                <div className="mt-2 text-sm text-muted-foreground">
                  A category with money or transactions can’t be deleted. Archive it from the Categories page instead.
                </div>
                <div className="mt-2 text-destructive font-semibold">
                  This action cannot be undone.
                </div>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => {
              setDeleteDialogOpen(false);
              setCategoryToDelete(null);
            }}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={confirmDeleteCategory}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Delete Category
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}


