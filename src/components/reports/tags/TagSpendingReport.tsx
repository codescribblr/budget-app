'use client';

import { useMemo } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Legend } from 'recharts';
import { formatCurrency } from '@/lib/utils';
import { chartCurrencyYAxisDefaults } from '@/lib/chart-formatters';
import type { TransactionWithSplits, Tag } from '@/lib/types';
import { LoadingSpinner } from '@/components/ui/loading-spinner';
import { allTags, matchedAmount } from '@/lib/split-tags';

interface TagSpendingReportProps {
  transactions: TransactionWithSplits[];
  tags: Tag[];
  startDate?: string;
  endDate?: string;
  loading?: boolean;
}

export default function TagSpendingReport({
  transactions,
  tags,
  startDate = '',
  endDate = '',
  loading = false,
}: TagSpendingReportProps) {
  const tagStats = useMemo(() => {
    // Filter transactions by date range if provided
    let filteredTransactions = transactions;
    if (startDate || endDate) {
      filteredTransactions = transactions.filter(t => {
        if (startDate && t.date < startDate) return false;
        if (endDate && t.date > endDate) return false;
        return true;
      });
    }

    // Calculate stats for each tag
    const stats = tags.map(tag => {
      const tagTransactions = filteredTransactions.filter(t =>
        allTags(t).some(tt => tt.id === tag.id)
      );
      const amountOf = (type: 'income' | 'expense') => tagTransactions
        .filter(t => t.transaction_type === type)
        .reduce((sum, t) => sum + matchedAmount(t, { tags: [tag.id] }), 0);
      const expenseAmount = amountOf('expense');
      const incomeAmount = amountOf('income');
      const totalAmount = expenseAmount - incomeAmount;

      return {
        tagId: tag.id,
        tagName: tag.name,
        tagColor: tag.color,
        transactionCount: tagTransactions.length,
        totalAmount,
        expenseAmount,
        incomeAmount,
      };
    })
    .filter(stat => stat.transactionCount > 0)
    .sort((a, b) => Math.abs(b.totalAmount) - Math.abs(a.totalAmount));

    return stats;
  }, [transactions, tags, startDate, endDate]);

  // Money under two tags is in both amounts, so the list does not add up to one total.
  const hasShared = transactions.some(t => t.splits.length
    ? t.splits.some(split => new Set([...(t.tags ?? []), ...(split.tags ?? [])].map(tag => tag.id)).size > 1)
    : (t.tags?.length ?? 0) > 1);

  const chartData = tagStats.map(stat => ({
    name: stat.tagName,
    expenses: stat.expenseAmount,
    income: stat.incomeAmount,
    net: stat.totalAmount,
  }));

  if (loading) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Spending by Tag</CardTitle>
          <CardDescription>Transaction totals grouped by tag</CardDescription>
        </CardHeader>
        <CardContent>
          <LoadingSpinner />
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Spending by Tag</CardTitle>
        <CardDescription>
          {startDate || endDate
            ? `Transactions from ${startDate || 'beginning'} to ${endDate || 'now'}`
            : 'All transactions'}
        </CardDescription>
        {hasShared && (
          <CardDescription>
            Some money has more than one tag. It counts in each of them, so these amounts add up to more than you spent.
          </CardDescription>
        )}
      </CardHeader>
      <CardContent>
        {tagStats.length === 0 ? (
          <div className="text-center py-8 text-muted-foreground">
            No transactions with tags found in this date range.
          </div>
        ) : (
          <div className="space-y-6">
            <ResponsiveContainer width="100%" height={400}>
              <BarChart data={chartData}>
                <XAxis
                  dataKey="name"
                  angle={-45}
                  textAnchor="end"
                  height={100}
                  interval={0}
                />
                <YAxis tick={{ fontSize: 12 }} {...chartCurrencyYAxisDefaults} />
                <Tooltip
                  content={({ active, payload, label }) => {
                    if (active && payload && payload.length) {
                      return (
                        <div className="bg-background border rounded-lg shadow-lg p-3">
                          <div className="font-semibold mb-2 text-foreground">Tag: {label}</div>
                          <div className="text-sm space-y-1">
                            {payload.map((entry: any, index: number) => (
                              <div key={index} className="text-foreground">
                                {entry.name}: {formatCurrency(entry.value)}
                              </div>
                            ))}
                          </div>
                        </div>
                      );
                    }
                    return null;
                  }}
                />
                <Legend />
                <Bar dataKey="expenses" fill="#ef4444" name="Expenses" />
                <Bar dataKey="income" fill="#22c55e" name="Income" />
              </BarChart>
            </ResponsiveContainer>

            <div className="space-y-2">
              <h3 className="font-semibold">Tag Summary</h3>
              <div className="space-y-1">
                {tagStats.map((stat) => (
                  <div
                    key={stat.tagId}
                    className="flex items-center justify-between p-2 border rounded hover:bg-gray-50"
                  >
                    <div className="flex items-center gap-2">
                      {stat.tagColor && (
                        <div
                          className="w-4 h-4 rounded-full border border-gray-300"
                          style={{ backgroundColor: stat.tagColor }}
                        />
                      )}
                      <span className="font-medium">{stat.tagName}</span>
                      <span className="text-sm text-muted-foreground">
                        ({stat.transactionCount} transaction{stat.transactionCount !== 1 ? 's' : ''})
                      </span>
                    </div>
                    <div className="text-right">
                      <div className={`font-semibold ${stat.totalAmount >= 0 ? 'text-red-600' : 'text-green-600'}`}>
                        {formatCurrency(Math.abs(stat.totalAmount))}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {stat.expenseAmount > 0 && stat.incomeAmount > 0 ? (
                          <>
                            {formatCurrency(stat.expenseAmount)} expenses • {formatCurrency(stat.incomeAmount)} income
                          </>
                        ) : stat.expenseAmount > 0 ? (
                          <>{formatCurrency(stat.expenseAmount)} expenses</>
                        ) : stat.incomeAmount > 0 ? (
                          <>{formatCurrency(stat.incomeAmount)} income</>
                        ) : (
                          <span className="text-muted-foreground">Net: {formatCurrency(Math.abs(stat.totalAmount))}</span>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

