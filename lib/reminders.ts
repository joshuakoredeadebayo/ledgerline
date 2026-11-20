/** Small pure helpers for reminders: weeks, budget levels and plain-language amounts. No database access. */

/** The ISO week a date falls in, such as "2026-W46" (weeks start on Monday). Used to send a reminder at most once a week. */
export function weekKey(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d));
  const dayNumber = date.getUTCDay() || 7; // Monday = 1 ... Sunday = 7
  date.setUTCDate(date.getUTCDate() + 4 - dayNumber); // the Thursday of this week decides the year
  const yearStart = Date.UTC(date.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((date.getTime() - yearStart) / 86_400_000 + 1) / 7);
  return `${date.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

/** The first day of the month containing `iso`. */
export const monthStart = (iso: string) => `${iso.slice(0, 7)}-01`;

export type BudgetLevel = "over" | "near";

/**
 * Where spending stands against a limit: "over" once it reaches the limit, "near" once it reaches the
 * alert share (80% by default), otherwise nothing to say. A limit of zero never alerts.
 */
export function budgetLevel(spent: number, amount: number, alertPercent: number): BudgetLevel | null {
  if (!(amount > 0)) return null;
  const spentCents = Math.round(spent * 100);
  const limitCents = Math.round(amount * 100);
  if (spentCents >= limitCents) return "over";
  if (spentCents * 100 >= limitCents * alertPercent) return "near";
  return null;
}

export const daysBetween = (fromIso: string, toIso: string): number => {
  const a = Date.UTC(Number(fromIso.slice(0, 4)), Number(fromIso.slice(5, 7)) - 1, Number(fromIso.slice(8, 10)));
  const b = Date.UTC(Number(toIso.slice(0, 4)), Number(toIso.slice(5, 7)) - 1, Number(toIso.slice(8, 10)));
  return Math.round((b - a) / 86_400_000);
};

/** "₦1,200.00 and $50.00": amounts are never added across currencies. */
export function describeTotals(totals: Map<string, number>, format: (amount: number, currency: string) => string): string {
  return [...totals.entries()].map(([currency, total]) => format(total, currency)).join(" and ");
}
