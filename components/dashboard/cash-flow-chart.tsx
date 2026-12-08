"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { areaPath, bucketDaily, compactMoney, linePath, monotoneSegments, niceScale } from "@/lib/cash-flow";
import { formatCurrency } from "@/lib/utils";

const IN_COLOR = "#100DED"; // money in: the brand blue
const OUT_COLOR = "#8C9BFF"; // money out: a lighter blue

const H = 236;
const PAD = { l: 44, r: 16, t: 14, b: 28 };

/**
 * Bank cash flow for one month as two smooth lines with a soft fill, plain SVG with no chart library. Money in is the
 * dark blue line and money out the lighter one. It shows weekly totals by default (a readable curve even when most days
 * are quiet) and can switch to daily; hovering a point shows its exact amounts.
 */
export function CashFlowChart({
  daily,
  currency,
  emptyHint,
}: {
  /** Index 0 = day 1 of the month. */
  daily: { out: number; in: number }[];
  currency: string;
  /** Shown under the empty-state message (e.g. a link to the latest month with data). */
  emptyHint?: React.ReactNode;
}) {
  const id = useId().replace(/:/g, "");
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(520);
  const [mode, setMode] = useState<"week" | "day">("week");
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setWidth(Math.max(280, Math.floor(el.clientWidth)));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const hasData = daily.some((d) => d.out > 0 || d.in > 0);
  const points = useMemo(() => bucketDaily(daily, mode), [daily, mode]);

  const innerW = width - PAD.l - PAD.r;
  const innerH = H - PAD.t - PAD.b;
  const baseline = PAD.t + innerH;
  const { max, step } = niceScale(Math.max(1, ...points.flatMap((p) => [p.in, p.out])));
  const lastDay = Math.max(2, daily.length);
  const X = (day: number) => PAD.l + ((day - 1) / (lastDay - 1)) * innerW;
  const Y = (v: number) => baseline - (v / max) * innerH;

  const inPts = points.map((p) => ({ x: X(p.startDay), y: Y(p.in) }));
  const outPts = points.map((p) => ({ x: X(p.startDay), y: Y(p.out) }));
  const inSegs = monotoneSegments(inPts);
  const outSegs = monotoneSegments(outPts);
  const ticks = [0, 1, 2, 3, 4].map((n) => n * step);
  const labelDays = [1, 8, 15, 22, 29].filter((d) => d <= daily.length);

  if (!hasData) {
    return (
      <div className="flex h-[230px] flex-col items-center justify-center gap-1.5 rounded-lg bg-ink-50 px-4 text-center">
        <p className="text-sm text-ink-600">No bank activity in this month.</p>
        {emptyHint && <p className="text-xs text-ink-500">{emptyHint}</p>}
      </div>
    );
  }

  const totalIn = daily.reduce((n, d) => n + d.in, 0);
  const totalOut = daily.reduce((n, d) => n + d.out, 0);
  const active = hover !== null ? points[hover] : null;
  const activeX = hover !== null ? inPts[hover]!.x : 0;
  const label = (p: { startDay: number; endDay: number }) => (p.startDay === p.endDay ? `Day ${p.startDay}` : `Days ${p.startDay} to ${p.endDay}`);

  return (
    <div ref={box} className="relative w-full min-w-0">
      <div className="mb-1 flex justify-end">
        <div role="group" aria-label="Group by" className="inline-flex rounded-full bg-ink-50 p-0.5 text-xs font-medium">
          {(["week", "day"] as const).map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={mode === m}
              onClick={() => {
                setMode(m);
                setHover(null);
              }}
              className={`rounded-full px-3 py-1 transition-colors ${mode === m ? "bg-white text-accent-700 shadow-sm" : "text-ink-500 hover:text-ink-800"}`}
            >
              {m === "week" ? "Weekly" : "Daily"}
            </button>
          ))}
        </div>
      </div>

      <svg
        width={width}
        height={H}
        viewBox={`0 0 ${width} ${H}`}
        role="img"
        aria-label={`Bank cash flow in ${currency}: ${formatCurrency(totalIn, currency)} in and ${formatCurrency(totalOut, currency)} out`}
        className="block max-w-full"
        style={{ width: "100%", height: H }}
        onPointerMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const px = e.clientX - rect.left;
          let best = 0;
          inPts.forEach((p, i) => {
            if (Math.abs(p.x - px) < Math.abs(inPts[best]!.x - px)) best = i;
          });
          setHover(best);
        }}
        onPointerLeave={() => setHover(null)}
      >
        <defs>
          <linearGradient id={`${id}-in`} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor={IN_COLOR} stopOpacity="0.22" />
            <stop offset="100%" stopColor={IN_COLOR} stopOpacity="0" />
          </linearGradient>
          <linearGradient id={`${id}-out`} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor={OUT_COLOR} stopOpacity="0.28" />
            <stop offset="100%" stopColor={OUT_COLOR} stopOpacity="0" />
          </linearGradient>
        </defs>

        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.l} x2={width - PAD.r} y1={Y(t)} y2={Y(t)} stroke="#ececf6" />
            <text x={PAD.l - 8} y={Y(t) + 4} textAnchor="end" fontSize="12" fill="#62627f">
              {compactMoney(t)}
            </text>
          </g>
        ))}

        <path d={areaPath(outSegs, baseline)} fill={`url(#${id}-out)`} />
        <path d={areaPath(inSegs, baseline)} fill={`url(#${id}-in)`} />
        <path d={linePath(outSegs)} fill="none" stroke={OUT_COLOR} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
        <path d={linePath(inSegs)} fill="none" stroke={IN_COLOR} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />

        {hover !== null && <line x1={activeX} x2={activeX} y1={PAD.t} y2={baseline} stroke="#c9c9e6" strokeDasharray="3 3" />}
        {points.map((p, i) => {
          const showDots = mode === "week" || hover === i;
          if (!showDots) return null;
          return (
            <g key={p.startDay}>
              <circle cx={outPts[i]!.x} cy={outPts[i]!.y} r={hover === i ? 5 : 3.5} fill={OUT_COLOR} stroke="#fff" strokeWidth="1.5" />
              <circle cx={inPts[i]!.x} cy={inPts[i]!.y} r={hover === i ? 5 : 3.5} fill={IN_COLOR} stroke="#fff" strokeWidth="1.5" />
            </g>
          );
        })}

        {labelDays.map((d) => (
          <text key={d} x={X(d)} y={H - 8} textAnchor="middle" fontSize="12" fill="#62627f">
            {d}
          </text>
        ))}
      </svg>

      {active && (
        <div
          className="pointer-events-none absolute z-10 min-w-[9.5rem] rounded-lg border border-ink-100 bg-white px-3 py-2 text-xs shadow-panel"
          style={{ left: Math.min(Math.max(activeX < width * 0.55 ? activeX + 14 : activeX - 14 - 172, 0), width - 172), top: 40 }}
        >
          <p className="mb-1 font-semibold text-ink-900">{label(active)}</p>
          <p className="flex items-center justify-between gap-4 text-ink-700">
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full" style={{ background: IN_COLOR }} />
              Money in
            </span>
            <span className="tabular-nums font-medium text-ink-900">{formatCurrency(active.in, currency)}</span>
          </p>
          <p className="flex items-center justify-between gap-4 text-ink-700">
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full" style={{ background: OUT_COLOR }} />
              Money out
            </span>
            <span className="tabular-nums font-medium text-ink-900">{formatCurrency(active.out, currency)}</span>
          </p>
        </div>
      )}

      {/* The same numbers as a table, for screen readers. */}
      <table className="sr-only">
        <caption>{`Bank cash flow in ${currency}`}</caption>
        <thead>
          <tr>
            <th>Period</th>
            <th>Money in</th>
            <th>Money out</th>
          </tr>
        </thead>
        <tbody>
          {points.map((p) => (
            <tr key={p.startDay}>
              <td>{label(p)}</td>
              <td>{formatCurrency(p.in, currency)}</td>
              <td>{formatCurrency(p.out, currency)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
