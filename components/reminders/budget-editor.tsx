"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { copyBudgets, saveBudget } from "@/lib/actions/reminders";
import { budgetLevel } from "@/lib/reminders";
import { formatCurrency } from "@/lib/utils";
import { ACTION_BUTTON, ACTION_BUTTON_PRIMARY } from "@/components/ui/action-styles";

export interface BudgetRow {
  accountId: string;
  name: string;
  code: string | null;
  amount: number | null;
  alertPercent: number;
  spent: number;
}

const field =
  "h-9 w-full rounded-lg border border-ink-200 bg-white px-2.5 text-right text-sm tabular-nums text-ink-900 placeholder:text-ink-400 focus:border-accent-500 focus:outline-none focus:ring-1 focus:ring-accent-500";
const ALERTS = [50, 60, 70, 80, 90, 100];

function Row({ row, entityId, month, currency, canEdit }: { row: BudgetRow; entityId: string; month: string; currency: string; canEdit: boolean }) {
  const router = useRouter();
  const [amount, setAmount] = useState(row.amount === null ? "" : String(row.amount));
  const [alert, setAlert] = useState(String(row.alertPercent));
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const changed = amount !== (row.amount === null ? "" : String(row.amount)) || Number(alert) !== row.alertPercent;
  const level = row.amount !== null ? budgetLevel(row.spent, row.amount, row.alertPercent) : null;
  const pct = row.amount && row.amount > 0 ? (row.spent / row.amount) * 100 : 0;
  const bar = level === "over" ? "bg-status-exception" : level === "near" ? "bg-status-pending" : "bg-accent-500";

  const save = (clear: boolean) => {
    setError(null);
    startTransition(async () => {
      const value = clear || amount.trim() === "" ? null : Number(amount);
      const res = await saveBudget({ entityId, accountId: row.accountId, month, amount: value, alertPercent: Number(alert) });
      if (res.error) setError(res.error);
      else {
        if (value === null) setAmount("");
        router.refresh();
      }
    });
  };

  return (
    <tr className="align-top">
      <td className="px-5 py-4">
        <p className="font-medium text-ink-900">{row.name}</p>
        {row.code && <p className="text-xs text-ink-500">{row.code}</p>}
      </td>
      <td className="whitespace-nowrap px-3 py-4 text-right tabular-nums text-ink-900">{formatCurrency(row.spent, currency)}</td>
      <td className="px-3 py-4">
        {canEdit ? (
          <input type="number" min="0" step="0.01" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="No limit" aria-label={`Limit for ${row.name}`} className={`${field} w-36`} />
        ) : (
          <span className="block text-right tabular-nums text-ink-900">{row.amount === null ? "No limit" : formatCurrency(row.amount, currency)}</span>
        )}
      </td>
      <td className="px-3 py-4">
        {canEdit && (
          <select value={alert} onChange={(e) => setAlert(e.target.value)} aria-label={`Warn at for ${row.name}`} className="h-9 w-[5rem] rounded-lg border border-ink-200 bg-white pl-2.5 pr-8 text-sm text-ink-800 focus:border-accent-500 focus:outline-none focus:ring-1 focus:ring-accent-500">
            {ALERTS.map((a) => (
              <option key={a} value={a}>
                {a}%
              </option>
            ))}
          </select>
        )}
      </td>
      <td className="min-w-[13rem] px-3 py-4">
        {row.amount !== null ? (
          <>
            <div className="h-2 overflow-hidden rounded-full bg-ink-100">
              <div className={`h-full rounded-full ${bar}`} style={{ width: `${Math.min(100, pct)}%` }} />
            </div>
            <p className={`mt-1.5 text-xs ${level === "over" ? "font-medium text-status-exception" : level === "near" ? "font-medium text-status-pending" : "text-ink-500"}`}>
              {level === "over" ? `Over by ${formatCurrency(row.spent - row.amount, currency)}` : `${Math.round(pct)}% used · ${formatCurrency(row.amount - row.spent, currency)} left`}
            </p>
          </>
        ) : (
          <p className="text-xs text-ink-400">No limit set</p>
        )}
        {error && <p className="mt-1 text-xs text-status-exception">{error}</p>}
      </td>
      <td className="whitespace-nowrap px-5 py-4 text-right">
        {canEdit && (
          <div className="flex items-center justify-end gap-2">
            <button type="button" disabled={!changed || pending} onClick={() => save(false)} className={ACTION_BUTTON_PRIMARY}>
              {pending ? "Saving…" : "Save"}
            </button>
            {row.amount !== null && (
              <button type="button" disabled={pending} onClick={() => save(true)} className="text-xs font-medium text-ink-500 hover:text-status-exception">
                Remove
              </button>
            )}
          </div>
        )}
      </td>
    </tr>
  );
}

/** A spending limit per bank or card account for the month, with how much has gone out so far. */
export function BudgetEditor({
  rows,
  entityId,
  month,
  previousMonth,
  currency,
  canEdit,
}: {
  rows: BudgetRow[];
  entityId: string;
  month: string;
  previousMonth: string;
  currency: string;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [note, setNote] = useState<string | null>(null);

  return (
    <section className="overflow-hidden rounded-2xl border border-ink-100 bg-white shadow-subtle">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-ink-100 px-5 py-3.5">
        <div>
          <h2 className="text-[0.9375rem] font-semibold text-ink-900">Spending limits</h2>
          <p className="text-xs text-ink-500">Money going out of each account this month counts toward its limit. You&apos;re warned at the share you choose, and again at the limit.</p>
        </div>
        {canEdit && (
          <div className="flex flex-col items-end gap-1">
            <button
              type="button"
              disabled={pending}
              className={ACTION_BUTTON}
              onClick={() =>
                startTransition(async () => {
                  setNote(null);
                  const res = await copyBudgets({ entityId, fromMonth: previousMonth, toMonth: month });
                  if (res.error) setNote(res.error);
                  else setNote(res.copied ? `Copied ${res.copied} limit${res.copied === 1 ? "" : "s"}.` : "Nothing new to copy.");
                  router.refresh();
                })
              }
            >
              Copy last month&apos;s limits
            </button>
            {note && <p className="text-xs text-ink-500">{note}</p>}
          </div>
        )}
      </div>
      {rows.length === 0 ? (
        <p className="px-5 py-8 text-sm text-ink-500">No bank or card accounts are being reconciled for this entity yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-ink-100 bg-ink-50 text-left text-sm font-semibold text-accent-700">
                <th className="px-5 py-2.5">Account</th>
                <th className="px-3 py-2.5 text-right">Spent</th>
                <th className="px-3 py-2.5 text-right">Limit</th>
                <th className="px-3 py-2.5">Warn at</th>
                <th className="px-3 py-2.5">Progress</th>
                <th className="px-5 py-2.5" />
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-100">
              {rows.map((r) => (
                <Row key={`${r.accountId}-${month}-${r.amount}-${r.alertPercent}`} row={r} entityId={entityId} month={month} currency={currency} canEdit={canEdit} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
