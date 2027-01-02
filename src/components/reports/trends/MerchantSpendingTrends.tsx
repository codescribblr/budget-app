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
import { resolveMerchantDisplayName } from '@/lib/merchant-grouping';

interface MerchantSpendingTrendsProps {
  transactions: TransactionWithSplits[];
  categories: Category[];
}

const COLORS = [
  '#0088FE', '#00C49F', '#FFBB28', '#FF8042', '#8884D8',
  '#82CA9D', '#FFC658', '#FF6B9D', '#C084FC', '#FB923C',
];

export default function MerchantSpendingTrends({ transactions, categories }: MerchantSpendingTrendsProps) {
  const { topMerchants, monthlyData } = useMemo(() => {
    const byId = new Map(categories.map((category) => [category.id, category]));
    const totals = new Map<string, number>();
    const monthlyData = new Map<string, Map<string, number>>();
    for (const transaction of transactions) {
      const amount = transaction.splits.reduce((sum, split) => {
        const category = byId.get(split.category_id);
        if (!category || category.is_system || category.is_buffer) return sum;
        return sum + (transaction.transaction_type === 'income' ? -split.amount : split.amount);
      }, 0);
      if (!(amount > 0)) continue;
      const name = resolveMerchantDisplayName(transaction.description, transaction.merchant_name);
      totals.set(name, (totals.get(name) || 0) + amount);
      const month = transaction.date.slice(0, 7);
      if (!monthlyData.has(month)) monthlyData.set(month, new Map());
      const amounts = monthlyData.get(month)!;
      amounts.set(name, (amounts.get(name) || 0) + amount);
    }
    const topMerchants = [...totals].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name]) => name);
    return { topMerchants, monthlyData };
  }, [transactions, categories]);

  const [selectedMerchants, setSelectedMerchants] = useState<string[]>(topMerchants);

  const chartData = useMemo(() => [...monthlyData]
    .filter(([, amounts]) => selectedMerchants.some((name) => amounts.has(name)))
    .map(([monthKey, amounts]) => {
      const point: Record<string, number | string> = { month: monthLabel(monthKey), monthKey };
      for (const name of selectedMerchants) point[name] = amounts.get(name) || 0;
      return point;
    })
    .sort((a, b) => String(a.monthKey).localeCompare(String(b.monthKey))),
  [monthlyData, selectedMerchants]);

  const toggleMerchant = (merchantName: string) => {
    setSelectedMerchants(prev =>
      prev.includes(merchantName)
        ? prev.filter(name => name !== merchantName)
        : [...prev, merchantName]
    );
  };

  if (topMerchants.length === 0) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Merchant Spending Trends</CardTitle>
          <CardDescription>
            Track spending at your top merchants over time
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="text-center text-muted-foreground py-8">
            No merchant data available. Merchants are automatically grouped from transaction descriptions.
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Merchant Spending Trends</CardTitle>
        <CardDescription>
          Track spending at your top merchants over time
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="mb-4 flex flex-wrap gap-4">
          {topMerchants.map((merchantName, index) => (
            <div key={merchantName} className="flex items-center space-x-2">
              <OptionToggle
                id={`merchant-${index}`}
                checked={selectedMerchants.includes(merchantName)}
                onCheckedChange={() => toggleMerchant(merchantName)}
              />
              <Label
                htmlFor={`merchant-${index}`}
                className="cursor-pointer flex items-center gap-2"
              >
                <div
                  className="w-3 h-3 rounded-full"
                  style={{ backgroundColor: COLORS[index % COLORS.length] }}
                />
                {merchantName}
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
            {topMerchants.map((merchantName, index) => (
              selectedMerchants.includes(merchantName) && (
                <Line
                  key={merchantName}
                  type="monotone"
                  dataKey={merchantName}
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


