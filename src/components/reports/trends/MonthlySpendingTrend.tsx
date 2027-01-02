'use client';

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { formatCurrency } from '@/lib/utils';
import { chartCurrencyYAxisDefaults } from '@/lib/chart-formatters';
import type { SpendingMonth } from './monthly';
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, Legend } from 'recharts';

export default function MonthlySpendingTrend({ months: chartData }: { months: SpendingMonth[] }) {
  const totalSpent = chartData.reduce((sum, d) => sum + d.total, 0);
  const averageMonthly = chartData.length > 0 ? totalSpent / chartData.length : 0;
  const highestMonth = chartData.reduce((max, d) => d.total > max.total ? d : max, chartData[0] || { total: 0, month: '' });
  const lowestMonth = chartData.reduce((min, d) => d.total < min.total ? d : min, chartData[0] || { total: Infinity, month: '' });

  // Custom tooltip component
  const CustomTooltip = ({ active, payload }: any) => {
    if (active && payload && payload.length) {
      const data = payload[0].payload;
      return (
        <div className="bg-background border rounded-lg shadow-lg p-3">
          <div className="font-semibold mb-2 text-foreground">{data.month}</div>
          <div className="text-sm space-y-1">
            <div className="font-medium text-foreground">{formatCurrency(data.total)}</div>
            <div className="text-xs text-muted-foreground mt-2">
              <div>Total Transactions: {data.totalTransactions}</div>
              <div className="ml-2 space-y-0.5 mt-1">
                <div>• Categorized: {data.categorizedTransactions}</div>
                <div>• Uncategorized: {data.uncategorizedTransactions}</div>
                <div>• System: {data.systemTransactions}</div>
              </div>
            </div>
          </div>
        </div>
      );
    }
    return null;
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Monthly Spending Trend</CardTitle>
        <CardDescription>
          Total spending by month • Average: {formatCurrency(averageMonthly)}/month
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-3 gap-4 mb-6">
          <div className="p-4 bg-muted rounded-lg">
            <div className="text-sm text-muted-foreground">Total Spent</div>
            <div className="text-2xl font-bold">{formatCurrency(totalSpent)}</div>
          </div>
          <div className="p-4 bg-muted rounded-lg">
            <div className="text-sm text-muted-foreground">Highest Month</div>
            <div className="text-2xl font-bold">{formatCurrency(highestMonth?.total || 0)}</div>
            <div className="text-xs text-muted-foreground">{highestMonth?.month}</div>
          </div>
          <div className="p-4 bg-muted rounded-lg">
            <div className="text-sm text-muted-foreground">Lowest Month</div>
            <div className="text-2xl font-bold">{formatCurrency(lowestMonth?.total || 0)}</div>
            <div className="text-xs text-muted-foreground">{lowestMonth?.month}</div>
          </div>
        </div>

        <ResponsiveContainer width="100%" height={300}>
          <LineChart data={chartData}>
            <XAxis
              dataKey="month"
              tick={{ fontSize: 12 }}
              angle={-45}
              textAnchor="end"
              height={80}
            />
            <YAxis tick={{ fontSize: 12 }} {...chartCurrencyYAxisDefaults} />
            <Tooltip content={<CustomTooltip />} />
            <Legend />
            <Line
              type="monotone"
              dataKey="total"
              stroke="#0088FE"
              strokeWidth={2}
              name="Total Spending"
              dot={false}
              activeDot={{ r: 5, fill: '#0088FE', stroke: '#ffffff', strokeWidth: 2 }}
            />
          </LineChart>
        </ResponsiveContainer>
      </CardContent>
    </Card>
  );
}


