"use client";

import * as React from "react";

import { formatMoney, formatMonth, type MonthRow } from "@/lib/economics/model";

/**
 * Revenue against costs, by month and cumulatively. Both charts share one
 * selected month, whose exact numbers sit in the line under each title; hover,
 * tap or Tab moves it. The full numbers are in the table below the charts.
 *
 * Green and orange pass the colour-blind separation check; the obvious green
 * and rose pair from the brand palette does not.
 */
const REVENUE = "#1d9e75";
const COSTS = "#d9730d";
const SHOWN = 12;

/** A round number at or above the largest value, for the top gridline. */
function niceMax(cents: number): number {
  if (cents <= 0) return 10_000;
  const pow = 10 ** Math.floor(Math.log10(cents));
  return [1, 2, 4, 6, 8, 10].map((n) => n * pow).find((n) => n >= cents)!;
}

const axisLabel = (cents: number) =>
  `$${(cents / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;

export function EconomicsCharts({ months }: { months: MonthRow[] }) {
  const shown = months.slice(-SHOWN);
  const [picked, setPicked] = React.useState<string | null>(null);
  const index = Math.max(
    0,
    picked
      ? shown.findIndex((m) => m.month === picked)
      : shown.length - 1,
  );
  const m = shown[index];
  const prev = months[months.indexOf(m) - 1];

  const monthlyMax = niceMax(
    Math.max(...shown.map((s) => Math.max(s.revenue, s.costs))),
  );
  const cumMax = niceMax(
    Math.max(...shown.map((s) => Math.max(s.cumRevenue, s.cumCosts))),
  );
  const change = prev ? m.net - prev.net : null;

  return (
    <div className="flex flex-col gap-6">
      <Chart
        title="Revenue and costs by month"
        month={m.month}
        revenue={m.revenue}
        costs={m.costs}
        net={m.net}
        extra={
          change === null
            ? null
            : `net ${change < 0 ? "down" : "up"} ${formatMoney(Math.abs(change))} on ${formatMonth(prev.month)}`
        }
        max={monthlyMax}
        shown={shown}
        selected={index}
        onPick={setPicked}
      >
        <div className="absolute inset-0 flex items-end">
          {shown.map((s) => (
            <div
              key={s.month}
              className="flex h-full flex-1 items-end justify-center gap-0.5"
            >
              {[
                [s.revenue, REVENUE],
                [s.costs, COSTS],
              ].map(([value, color]) => (
                <div
                  key={color}
                  className="w-[30%] max-w-6 rounded-t"
                  style={{
                    height: `${(Math.max(0, value as number) / monthlyMax) * 100}%`,
                    background: color,
                  }}
                />
              ))}
            </div>
          ))}
        </div>
      </Chart>

      <Chart
        title="Cumulative revenue and costs"
        month={m.month}
        revenue={m.cumRevenue}
        costs={m.cumCosts}
        net={m.cumNet}
        extra="since the start"
        max={cumMax}
        shown={shown}
        selected={index}
        onPick={setPicked}
      >
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          className="absolute inset-0 size-full overflow-visible"
          aria-hidden
        >
          {(
            [
              ["cumRevenue", REVENUE],
              ["cumCosts", COSTS],
            ] as const
          ).map(([key, color]) => (
            <polyline
              key={key}
              fill="none"
              stroke={color}
              strokeWidth={2}
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
              points={shown
                .map(
                  (s, i) =>
                    `${((i + 0.5) / shown.length) * 100},${100 - (Math.max(0, s[key]) / cumMax) * 100}`,
                )
                .join(" ")}
            />
          ))}
        </svg>
        {(
          [
            [m.cumRevenue, REVENUE],
            [m.cumCosts, COSTS],
          ] as const
        ).map(([value, color]) => (
          <span
            key={color}
            className="absolute size-2.5 -translate-x-1/2 translate-y-1/2 rounded-full ring-2 ring-background"
            style={{
              left: `${((index + 0.5) / shown.length) * 100}%`,
              bottom: `${(Math.max(0, value) / cumMax) * 100}%`,
              background: color,
            }}
          />
        ))}
      </Chart>
    </div>
  );
}

function Key({ color, label }: { color: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="size-2.5 rounded-sm" style={{ background: color }} />
      {label}
    </span>
  );
}

/** Title, readout, gridlines and month buttons around one plot. */
function Chart({
  title,
  month,
  revenue,
  costs,
  net,
  extra,
  max,
  shown,
  selected,
  onPick,
  children,
}: {
  title: string;
  month: string;
  revenue: number;
  costs: number;
  net: number;
  extra: string | null;
  max: number;
  shown: MonthRow[];
  selected: number;
  onPick: (month: string) => void;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-xl border p-4">
      <h2 className="font-heading font-semibold">{title}</h2>
      <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm tabular-nums">
        <span className="font-medium">{formatMonth(month)}</span>
        <Key color={REVENUE} label={`Revenue ${formatMoney(revenue)}`} />
        <Key color={COSTS} label={`Costs ${formatMoney(costs)}`} />
        <span>
          Net {formatMoney(net)}
          {extra && <span className="text-muted-foreground"> ({extra})</span>}
        </span>
      </div>

      <div className="mt-4 flex gap-2">
        <div className="relative w-12 shrink-0 text-right text-xs text-muted-foreground tabular-nums">
          {[1, 0.5, 0].map((f) => (
            <span
              key={f}
              className="absolute right-0 -translate-y-1/2"
              style={{ top: `${(1 - f) * 11}rem` }}
            >
              {axisLabel(max * f)}
            </span>
          ))}
        </div>
        <div className="relative min-w-0 flex-1">
          <div className="relative h-44">
            {[0, 50, 100].map((t) => (
              <div
                key={t}
                className="absolute inset-x-0 border-t"
                style={{ top: `${t}%` }}
              />
            ))}
            {children}
          </div>
          <div className="flex pt-2 text-xs text-muted-foreground" aria-hidden>
            {shown.map((s, i) => (
              <span
                key={s.month}
                className={`flex-1 text-center ${i === selected ? "font-semibold text-foreground" : ""}`}
              >
                {formatMonth(s.month).slice(0, shown.length > 8 ? 1 : 3)}
              </span>
            ))}
          </div>
          <div className="absolute inset-0 flex">
            {shown.map((s, i) => (
              <button
                key={s.month}
                type="button"
                aria-label={`Show ${formatMonth(s.month, "long")}`}
                aria-pressed={i === selected}
                className={`flex-1 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring ${i === selected ? "bg-foreground/5" : ""}`}
                onMouseEnter={() => onPick(s.month)}
                onFocus={() => onPick(s.month)}
                onClick={() => onPick(s.month)}
              />
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
