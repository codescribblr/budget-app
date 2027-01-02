'use client';

import { useMemo, useState } from 'react';
import { monthLabel } from './monthly';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { formatCurrency } from '@/lib/utils';
import { chartCurrencyYAxisDefaults } from '@/lib/chart-formatters';
import type { TransactionWithSplits, Category } from '@/lib/types';
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, Legend } from 'recharts';
import { OptionToggle } from '@/components/ui/option-toggle';
import { Label } from '@/components/ui/label';

interface CategorySpendingTrendsProps {
  transactions: TransactionWithSplits[];
  categories: Category[];
}

const COLORS = [
  '#0088FE', '#00C49F', '#FFBB28', '#FF8042', '#8884D8',
  '#82CA9D', '#FFC658', '#FF6B9D', '#C084FC', '#FB923C',
];

export default function CategorySpendingTrends({ transactions, categories }: CategorySpendingTrendsProps) {
  const { topCategories, monthlyData, byId } = useMemo(() => {
    const byId = new Map(categories.map((category) => [category.id, category]));
    const totals = new Map<number, number>();
    const monthlyData = new Map<string, Map<number, number>>();
    for (const transaction of transactions) {
      const month = transaction.date.slice(0, 7);
      if (!monthlyData.has(month)) monthlyData.set(month, new Map());
      const amounts = monthlyData.get(month)!;
      for (const split of transaction.splits) {
        const id = split.category_id;
        const category = byId.get(id);
        if (!category || category.is_system || category.is_buffer) continue;
        const amount = transaction.transaction_type === 'income' ? -split.amount : split.amount;
        totals.set(id, (totals.get(id) || 0) + amount);
        amounts.set(id, (amounts.get(id) || 0) + amount);
      }
    }
    const topCategories = [...totals].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([id]) => byId.get(id)!);
    return { topCategories, monthlyData, byId };
  }, [transactions, categories]);

  const [selectedCategories, setSelectedCategories] = useState<number[]>(topCategories.map(c => c.id));

  const chartData = useMemo(() => [...monthlyData]
    .map(([monthKey, amounts]) => {
      const point: Record<string, number | string> = { month: monthLabel(monthKey), monthKey };
      for (const id of selectedCategories) {
        const category = byId.get(id);
        if (category) point[category.name] = amounts.get(id) || 0;
      }
      return point;
    })
    .sort((a, b) => String(a.monthKey).localeCompare(String(b.monthKey))),
  [monthlyData, byId, selectedCategories]);

  const toggleCategory = (categoryId: number) => {
    setSelectedCategories(prev =>
      prev.includes(categoryId)
        ? prev.filter(id => id !== categoryId)
        : [...prev, categoryId]
    );
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Category Spending Trends</CardTitle>
        <CardDescription>
          Compare spending across categories over time
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="mb-4 flex flex-wrap gap-4">
          {topCategories.map((category, index) => (
            <div key={category.id} className="flex items-center space-x-2">
              <OptionToggle
                id={`cat-${category.id}`}
                checked={selectedCategories.includes(category.id)}
                onCheckedChange={() => toggleCategory(category.id)}
              />
              <Label
                htmlFor={`cat-${category.id}`}
                className="cursor-pointer flex items-center gap-2"
              >
                <div
                  className="w-3 h-3 rounded-full"
                  style={{ backgroundColor: COLORS[index % COLORS.length] }}
                />
                {category.name}
              </Label>
            </div>
          ))}
        </div>

        <ResponsiveContainer width="100%" height={350}>
          <LineChart data={chartData}>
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
                            <span
                              className="inline-block w-3 h-3 rounded-full mr-2"
                              style={{ backgroundColor: entry.color }}
                            />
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
            {topCategories.map((category, index) => (
              selectedCategories.includes(category.id) && (
                <Line
                  key={category.id}
                  type="monotone"
                  dataKey={category.name}
                  stroke={COLORS[index % COLORS.length]}
                  strokeWidth={2}
                  dot={false}
                  activeDot={{ r: 5, fill: COLORS[index % COLORS.length], stroke: '#ffffff', strokeWidth: 2 }}
                />
              )
            ))}
          </LineChart>
        </ResponsiveContainer>
      </CardContent>
    </Card>
  );
}


