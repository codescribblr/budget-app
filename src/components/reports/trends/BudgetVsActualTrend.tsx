'use client';

import { useMemo } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { formatCurrency } from '@/lib/utils';
import { chartCurrencyYAxisDefaults } from '@/lib/chart-formatters';
import type { Category } from '@/lib/types';
import type { SpendingMonth } from './monthly';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Legend, ReferenceLine } from 'recharts';

interface BudgetVsActualTrendProps {
  months: SpendingMonth[];
  categories: Category[];
}

export default function BudgetVsActualTrend({ months, categories }: BudgetVsActualTrendProps) {
  const chartData = useMemo(() => {
    const budget = categories.filter(c => !c.is_system && !c.is_buffer).reduce((sum, c) => sum + c.monthly_amount, 0);
    return months.map(({ month, monthKey, total: actual }) => ({
      month, monthKey, budget, actual, variance: budget - actual, percentOfBudget: budget > 0 ? (actual / budget) * 100 : 0,
    }));
  }, [months, categories]);

  const averageVariance = chartData.length > 0
    ? chartData.reduce((sum, d) => sum + d.variance, 0) / chartData.length
    : 0;

  const monthsOverBudget = chartData.filter(d => d.actual > d.budget).length;
  const monthsUnderBudget = chartData.filter(d => d.actual <= d.budget).length;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Budget vs Actual Spending</CardTitle>
        <CardDescription>
          Compare your budgeted amounts to actual spending each month
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-3 gap-4 mb-6">
          <div className="p-4 bg-muted rounded-lg">
            <div className="text-sm text-muted-foreground">Avg Variance</div>
            <div className={`text-2xl font-bold ${averageVariance >= 0 ? 'text-green-600' : 'text-red-600'}`}>
              {averageVariance >= 0 ? '+' : ''}{formatCurrency(averageVariance)}
            </div>
            <div className="text-xs text-muted-foreground">
              {averageVariance >= 0 ? 'Under budget' : 'Over budget'}
            </div>
          </div>
          <div className="p-4 bg-muted rounded-lg">
            <div className="text-sm text-muted-foreground">Months Under Budget</div>
            <div className="text-2xl font-bold text-green-600">{monthsUnderBudget}</div>
            <div className="text-xs text-muted-foreground">
              {chartData.length > 0 ? Math.round((monthsUnderBudget / chartData.length) * 100) : 0}% of months
            </div>
          </div>
          <div className="p-4 bg-muted rounded-lg">
            <div className="text-sm text-muted-foreground">Months Over Budget</div>
            <div className="text-2xl font-bold text-red-600">{monthsOverBudget}</div>
            <div className="text-xs text-muted-foreground">
              {chartData.length > 0 ? Math.round((monthsOverBudget / chartData.length) * 100) : 0}% of months
            </div>
          </div>
        </div>

        <ResponsiveContainer width="100%" height={350}>
          <BarChart data={chartData}>
            <XAxis
              dataKey="month"
              tick={{ fontSize: 12 }}
              angle={-45}
              textAnchor="end"
              height={80}
            />
            <YAxis tick={{ fontSize: 12 }} {...chartCurrencyYAxisDefaults} />
            <Tooltip
              content={({ active, payload, label }) => {
                if (active && payload && payload.length) {
                  return (
                    <div className="bg-background border rounded-lg shadow-lg p-3">
                      <div className="font-semibold mb-2 text-foreground">{label}</div>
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
            <ReferenceLine y={0} stroke="#000" />
            <Bar dataKey="budget" fill="#82ca9d" name="Budget" />
            <Bar dataKey="actual" fill="#8884d8" name="Actual Spending" />
          </BarChart>
        </ResponsiveContainer>
      </CardContent>
    </Card>
  );
}


