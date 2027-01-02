'use client';

import { useMemo } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { formatCurrency } from '@/lib/utils';
import { chartCurrencyYAxisDefaults } from '@/lib/chart-formatters';
import type { SpendingMonth } from './monthly';
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, Legend, Area, ComposedChart } from 'recharts';

export default function SpendingVelocityTrend({ months }: { months: SpendingMonth[] }) {
  const chartData = useMemo(() => months.map(({ month, monthKey, total }) => {
    const [year, number] = monthKey.split('-').map(Number);
    const days = new Date(year, number, 0).getDate();
    return { month, monthKey, total, dailyAverage: total / days, days };
  }), [months]);

  const overallDailyAverage = chartData.length > 0
    ? chartData.reduce((sum, d) => sum + d.dailyAverage, 0) / chartData.length
    : 0;

  const highestVelocity = chartData.reduce(
    (max, d) => d.dailyAverage > max.dailyAverage ? d : max,
    chartData[0] || { dailyAverage: 0, month: '' }
  );

  const lowestVelocity = chartData.reduce(
    (min, d) => d.dailyAverage < min.dailyAverage ? d : min,
    chartData[0] || { dailyAverage: Infinity, month: '' }
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle>Spending Velocity</CardTitle>
        <CardDescription>
          Average daily spending rate by month
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-3 gap-4 mb-6">
          <div className="p-4 bg-muted rounded-lg">
            <div className="text-sm text-muted-foreground">Avg Daily Spending</div>
            <div className="text-2xl font-bold">{formatCurrency(overallDailyAverage)}</div>
            <div className="text-xs text-muted-foreground">per day</div>
          </div>
          <div className="p-4 bg-muted rounded-lg">
            <div className="text-sm text-muted-foreground">Highest Velocity</div>
            <div className="text-2xl font-bold">{formatCurrency(highestVelocity?.dailyAverage || 0)}</div>
            <div className="text-xs text-muted-foreground">{highestVelocity?.month}</div>
          </div>
          <div className="p-4 bg-muted rounded-lg">
            <div className="text-sm text-muted-foreground">Lowest Velocity</div>
            <div className="text-2xl font-bold">{formatCurrency(lowestVelocity?.dailyAverage || 0)}</div>
            <div className="text-xs text-muted-foreground">{lowestVelocity?.month}</div>
          </div>
        </div>

        <ResponsiveContainer width="100%" height={300}>
          <ComposedChart data={chartData}>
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
            <Area
              type="monotone"
              dataKey="dailyAverage"
              fill="#8884d8"
              stroke="#8884d8"
              fillOpacity={0.3}
              name="Daily Average"
              dot={false}
              activeDot={{ r: 5, fill: '#8884d8', stroke: '#ffffff', strokeWidth: 2 }}
            />
            <Line
              type="monotone"
              dataKey="dailyAverage"
              stroke="#0088FE"
              strokeWidth={2}
              name="Daily Spending Rate"
              dot={false}
              activeDot={{ r: 5, fill: '#0088FE', stroke: '#ffffff', strokeWidth: 2 }}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </CardContent>
    </Card>
  );
}


