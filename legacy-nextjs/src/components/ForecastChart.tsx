"use client";

import { Bar, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

export type ChartRow = { label: string; actual: number | null; forecast: number | null };

const ACTUAL = "#2a78d6"; // categorical slot 1
const FORECAST = "#eb6834"; // categorical slot 2
const nf = (v: number) => v.toLocaleString("th-TH", { maximumFractionDigits: 0 });

export function ForecastChart({ data, title }: { data: ChartRow[]; title: string }) {
  return (
    <figure className="w-full">
      <figcaption className="mb-1 text-sm font-semibold">{title}</figcaption>
      <div className="h-72 w-full">
        <ResponsiveContainer>
          <ComposedChart data={data} margin={{ top: 8, right: 12, left: 8, bottom: 0 }} barCategoryGap={2}>
            <CartesianGrid stroke="#e5e7eb" vertical={false} />
            <XAxis dataKey="label" tick={{ fontSize: 11, fill: "#6b7280" }} tickLine={false} axisLine={{ stroke: "#d1d5db" }} interval="preserveStartEnd" />
            <YAxis tick={{ fontSize: 11, fill: "#6b7280" }} tickFormatter={nf} tickLine={false} axisLine={false} width={72} unit="" />
            <Tooltip
              formatter={(v, name) => [typeof v === "number" ? `${v.toLocaleString("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 4 })} kWh` : "-", name]}
              contentStyle={{ fontSize: 12, borderRadius: 8 }}
            />
            <Legend wrapperStyle={{ fontSize: 12 }} />
            <Bar dataKey="actual" name="ผลิตได้จริง" fill={ACTUAL} radius={[4, 4, 0, 0]} stroke="#fff" strokeWidth={1} />
            <Line dataKey="forecast" name="ประมาณการ" stroke={FORECAST} strokeWidth={2} dot={{ r: 4, fill: FORECAST, stroke: "#fff", strokeWidth: 2 }} connectNulls />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </figure>
  );
}
