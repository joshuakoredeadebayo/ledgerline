/**
 * The arithmetic behind the cash flow chart, with no drawing code so it can be tested on its own.
 */

export interface DayFlow {
  in: number;
  out: number;
}

export interface FlowPoint {
  /** First and last day of the month this point covers (the same day for a daily point). */
  startDay: number;
  endDay: number;
  in: number;
  out: number;
}

/**
 * Groups a month's daily totals into points. "week" gives one point per 7 days (days 1 to 7, 8 to 14, and so on), which
 * is what makes a smooth curve readable when most days have no bank activity; "day" gives one point per day. Nothing is
 * lost: the points always add up to the same totals as the days.
 */
export function bucketDaily(daily: DayFlow[], mode: "week" | "day"): FlowPoint[] {
  const size = mode === "week" ? 7 : 1;
  const out: FlowPoint[] = [];
  for (let start = 0; start < daily.length; start += size) {
    const slice = daily.slice(start, start + size);
    out.push({
      startDay: start + 1,
      endDay: start + slice.length,
      in: slice.reduce((n, d) => n + d.in, 0),
      out: slice.reduce((n, d) => n + d.out, 0),
    });
  }
  return out;
}

/** A tidy top of the axis and step size (for example 0, 5K, 10K, 15K, 20K) instead of whatever the biggest value is. */
export function niceScale(maxValue: number, intervals = 4): { max: number; step: number } {
  const raw = Math.max(1, maxValue) / intervals;
  const exp = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((f) => f * exp).find((v) => v >= raw) ?? 10 * exp;
  return { step, max: step * intervals };
}

export const compactMoney = (v: number) => new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(v);

export interface Pt {
  x: number;
  y: number;
}
export interface Segment {
  p0: Pt;
  c1: Pt;
  c2: Pt;
  p1: Pt;
}

/**
 * A smooth curve through the points that never swings past them (a monotone cubic, Fritsch and Carlson). A plain
 * smoothing curve can dip below zero between two quiet days, which would show money that doesn't exist; this one can't.
 */
export function monotoneSegments(pts: Pt[]): Segment[] {
  const n = pts.length;
  if (n < 2) return [];
  const dx: number[] = [];
  const m: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    dx[i] = pts[i + 1]!.x - pts[i]!.x;
    m[i] = (pts[i + 1]!.y - pts[i]!.y) / dx[i]!;
  }
  const t: number[] = new Array(n).fill(0);
  t[0] = m[0]!;
  t[n - 1] = m[n - 2]!;
  for (let i = 1; i < n - 1; i++) t[i] = m[i - 1]! * m[i]! <= 0 ? 0 : (m[i - 1]! + m[i]!) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (m[i] === 0) {
      t[i] = 0;
      t[i + 1] = 0;
      continue;
    }
    const a = t[i]! / m[i]!;
    const b = t[i + 1]! / m[i]!;
    const s = a * a + b * b;
    if (s > 9) {
      const tau = 3 / Math.sqrt(s);
      t[i] = tau * a * m[i]!;
      t[i + 1] = tau * b * m[i]!;
    }
  }
  const segs: Segment[] = [];
  for (let i = 0; i < n - 1; i++) {
    const p0 = pts[i]!;
    const p1 = pts[i + 1]!;
    const d = dx[i]! / 3;
    segs.push({ p0, c1: { x: p0.x + d, y: p0.y + t[i]! * d }, c2: { x: p1.x - d, y: p1.y - t[i + 1]! * d }, p1 });
  }
  return segs;
}

const f = (n: number) => Math.round(n * 100) / 100;

export function linePath(segs: Segment[]): string {
  if (segs.length === 0) return "";
  return `M${f(segs[0]!.p0.x)},${f(segs[0]!.p0.y)}` + segs.map((s) => ` C${f(s.c1.x)},${f(s.c1.y)} ${f(s.c2.x)},${f(s.c2.y)} ${f(s.p1.x)},${f(s.p1.y)}`).join("");
}

/** The same curve closed down to the baseline, for the soft fill underneath. */
export function areaPath(segs: Segment[], baselineY: number): string {
  if (segs.length === 0) return "";
  const first = segs[0]!.p0;
  const last = segs[segs.length - 1]!.p1;
  return `${linePath(segs)} L${f(last.x)},${f(baselineY)} L${f(first.x)},${f(baselineY)} Z`;
}
