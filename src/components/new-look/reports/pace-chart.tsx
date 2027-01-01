"use client";
import { Area, CartesianGrid, ComposedChart, Line, ReferenceDot, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { SpendingPace } from "@/lib/spending-history/pace";
import { about, axis, dateOf, dayName } from "./format";

/** This month's running total against the usual one. Loaded on its own, because charts are large. */
export default function PaceChart({ pace, month }: { pace: Extract<SpendingPace, { status: "ready" }>; month: string }) {
  const points = pace.points.map((point) => ({ ...point, range: [point.low, point.high] }));
  const ticks = [1, 8, 15, 22, points.length];
  return (
    <ResponsiveContainer width="100%" height="100%">
      <ComposedChart data={points} margin={{ top: 14, right: 12, bottom: 0, left: 0 }}>
        <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 5" />
        <XAxis dataKey="day" type="number" domain={[1, points.length]} ticks={ticks} tickLine={false} axisLine={false} tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} tickFormatter={(day) => dayName(dateOf(month, day)).replace(/^(\w{3})\w*/, "$1")} />
        <YAxis width={52} tickCount={4} tickLine={false} axisLine={false} tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} tickFormatter={axis} />
        <Tooltip
          cursor={{ stroke: "var(--muted-foreground)", strokeWidth: 1 }}
          content={({ active, payload }) => {
            const point = payload?.[0]?.payload as (typeof points)[number] | undefined;
            return active && point ? (
              <div className="nl-report-tip">
                <strong>Through {dayName(dateOf(month, point.day))}</strong>
                {point.now !== null && <span>This month <b>{about(point.now)}</b></span>}
                <span>Usually <b>{about(point.usual)}</b></span>
                <span>Lowest to highest <b>{about(point.low)} to {about(point.high)}</b></span>
              </div>
            ) : null;
          }}
        />
        <Area dataKey="range" stroke="none" fill="var(--muted-foreground)" fillOpacity={0.16} isAnimationActive={false} activeDot={false} />
        <Line dataKey="usual" stroke="var(--muted-foreground)" strokeWidth={2} strokeDasharray="5 4" dot={false} activeDot={false} isAnimationActive={false} />
        <Line dataKey="now" stroke="var(--primary)" strokeWidth={2.5} dot={false} activeDot={{ r: 5, fill: "var(--primary)", stroke: "var(--card)", strokeWidth: 2 }} isAnimationActive={false} />
        <ReferenceDot x={pace.day} y={pace.now} r={5} fill="var(--primary)" stroke="var(--card)" strokeWidth={2} />
      </ComposedChart>
    </ResponsiveContainer>
  );
}
