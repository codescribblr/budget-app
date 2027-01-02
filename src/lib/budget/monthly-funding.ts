import type { SupabaseClient } from '@supabase/supabase-js';
import { fetchAllPages } from '@/lib/supabase/fetch-all-pages';
import type { Category } from '@/lib/types';

type FundingCategory = Pick<Category, 'id' | 'name' | 'monthly_amount' | 'current_balance'>;
interface FundingRecord {
  category_id: number;
  target_amount: number | null;
  funded_amount: number;
}

export function readFundingCategories(supabase: SupabaseClient, accountId: number) {
  return fetchAllPages<FundingCategory>(async (from, to) => {
    const { data, error } = await supabase.from('categories')
      .select('id, name, monthly_amount, current_balance')
      .eq('account_id', accountId)
      .order('sort_order').order('id').range(from, to);
    if (error) throw error;
    return data ?? [];
  });
}

export function readMonthlyFunding(supabase: SupabaseClient, accountId: number, month: string) {
  return fetchAllPages<FundingRecord>(async (from, to) => {
    const { data, error } = await supabase.from('category_monthly_funding')
      .select('category_id, target_amount, funded_amount')
      .eq('account_id', accountId).eq('month', month)
      .order('id').range(from, to);
    if (error) throw error;
    return data ?? [];
  });
}

export function monthlyFunding(month: string, categories: FundingCategory[], records: FundingRecord[]) {
  // Each member can contribute to the same envelope. Keep the first target
  // and sum all contributions, without rescanning the records per envelope.
  const byCategory = new Map<number, { target: number | null; funded: number }>();
  for (const row of records) {
    const funding = byCategory.get(row.category_id) ?? { target: row.target_amount, funded: 0 };
    funding.funded += Number(row.funded_amount);
    byCategory.set(row.category_id, funding);
  }

  const categoriesWithFunding = categories.map(category => {
    const funding = byCategory.get(category.id);
    const targetAmount = funding?.target || category.monthly_amount || 0;
    const fundedAmount = funding?.funded ?? 0;
    return {
      categoryId: category.id,
      categoryName: category.name,
      currentBalance: category.current_balance,
      targetAmount,
      fundedAmount,
      remainingToFund: Math.max(0, targetAmount - fundedAmount),
      fundingPercentage: targetAmount > 0 ? Math.round((fundedAmount / targetAmount) * 100) : 0,
      fullyFunded: fundedAmount >= targetAmount,
    };
  });

  const totalTarget = categoriesWithFunding.reduce((sum, c) => sum + c.targetAmount, 0);
  const totalFunded = categoriesWithFunding.reduce((sum, c) => sum + c.fundedAmount, 0);
  return {
    month,
    categories: categoriesWithFunding,
    summary: {
      totalTarget,
      totalFunded,
      totalRemaining: Math.max(0, totalTarget - totalFunded),
      fundingPercentage: totalTarget > 0 ? Math.round((totalFunded / totalTarget) * 100) : 0,
      categoriesFullyFunded: categoriesWithFunding.filter(c => c.fullyFunded).length,
      totalCategories: categoriesWithFunding.length,
    },
  };
}
