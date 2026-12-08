"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { Plus, Trash2 } from "lucide-react";
import { deleteEmployee, saveEmployee } from "@/lib/actions/payroll";
import { computePayroll, type PayrollRules } from "@/lib/payroll";
import { formatCurrency } from "@/lib/utils";
import { Button } from "@/components/ui/button";

export interface PayItemForm {
  id: string;
  name: string;
  kind: "earning" | "deduction";
  amount: string;
  taxable: boolean;
  pensionable: boolean;
  basic: boolean;
  reducesTax: boolean;
}

export interface EmployeeFormInitial {
  id?: string;
  entityId: string;
  employeeNumber: string;
  fullName: string;
  email: string;
  jobTitle: string;
  department: string;
  hireDate: string;
  terminationDate: string;
  annualRent: string;
  payItems: PayItemForm[];
}

const field = "h-10 w-full rounded-lg border border-ink-200 bg-white px-3 text-sm text-ink-900 placeholder:text-ink-400 focus:border-accent-500 focus:outline-none focus:ring-1 focus:ring-accent-500";
const newId = () => `i${Math.random().toString(36).slice(2, 10)}`;

const PRESETS: { label: string; make: () => PayItemForm }[] = [
  { label: "Basic salary", make: () => ({ id: newId(), name: "Basic salary", kind: "earning", amount: "", taxable: true, pensionable: true, basic: true, reducesTax: false }) },
  { label: "Housing allowance", make: () => ({ id: newId(), name: "Housing allowance", kind: "earning", amount: "", taxable: true, pensionable: true, basic: false, reducesTax: false }) },
  { label: "Transport allowance", make: () => ({ id: newId(), name: "Transport allowance", kind: "earning", amount: "", taxable: true, pensionable: true, basic: false, reducesTax: false }) },
  { label: "Other allowance", make: () => ({ id: newId(), name: "Other allowance", kind: "earning", amount: "", taxable: true, pensionable: false, basic: false, reducesTax: false }) },
  { label: "Loan repayment", make: () => ({ id: newId(), name: "Loan repayment", kind: "deduction", amount: "", taxable: false, pensionable: false, basic: false, reducesTax: false }) },
];

function Check({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint: string }) {
  return (
    <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-ink-600" title={hint}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="h-3.5 w-3.5 rounded border-ink-300 text-accent-500 focus:ring-accent-500" />
      {label}
    </label>
  );
}

/**
 * An employee's details and their regular monthly pay items, with a live estimate of the payslip they produce under
 * the entity's current rules, so a mistake in a pay item shows up before it is saved.
 */
export function EmployeeForm({
  entities,
  rulesByEntity,
  initial,
  canDelete,
}: {
  entities: { id: string; name: string; currency: string }[];
  rulesByEntity: Record<string, PayrollRules>;
  initial: EmployeeFormInitial;
  canDelete: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [v, setV] = useState(initial);
  const set = (patch: Partial<EmployeeFormInitial>) => setV((p) => ({ ...p, ...patch }));
  const setItem = (id: string, patch: Partial<PayItemForm>) => set({ payItems: v.payItems.map((i) => (i.id === id ? { ...i, ...patch } : i)) });

  const entity = entities.find((e) => e.id === v.entityId);
  const currency = entity?.currency ?? "NGN";
  const rules = rulesByEntity[v.entityId];

  const preview = useMemo(() => {
    if (!rules) return null;
    const cents = (s: string) => Math.round((Number(s) || 0) * 100);
    return computePayroll(
      {
        items: v.payItems.map((i) => ({ id: i.id, name: i.name || "Item", kind: i.kind, amountCents: cents(i.amount), taxable: i.taxable, pensionable: i.pensionable, basic: i.basic, reducesTax: i.reducesTax })),
        annualRentCents: cents(v.annualRent),
      },
      rules
    );
  }, [v.payItems, v.annualRent, rules]);

  const submit = () => {
    setError(null);
    startTransition(async () => {
      const res = await saveEmployee({
        id: v.id,
        entityId: v.entityId,
        employeeNumber: v.employeeNumber,
        fullName: v.fullName,
        email: v.email,
        jobTitle: v.jobTitle,
        department: v.department,
        hireDate: v.hireDate,
        terminationDate: v.terminationDate,
        annualRent: Number(v.annualRent) || 0,
        payItems: v.payItems.map((i) => ({ ...i, amount: Number(i.amount) || 0 })),
      });
      if (res.error) setError(res.error);
      else router.push("/payroll/employees");
    });
  };

  const money = (cents: number) => formatCurrency(cents / 100, currency);

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
      <div className="space-y-5 lg:col-span-2">
        <section className="space-y-4 rounded-2xl border border-ink-100 bg-white p-5 shadow-subtle">
          <h2 className="text-[0.9375rem] font-semibold text-ink-900">Details</h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className="flex flex-col gap-1.5 text-sm font-medium text-ink-700">
              Full name
              <input value={v.fullName} onChange={(e) => set({ fullName: e.target.value })} maxLength={160} className={field} />
            </label>
            <label className="flex flex-col gap-1.5 text-sm font-medium text-ink-700">
              Entity
              <select value={v.entityId} disabled={!!v.id} onChange={(e) => set({ entityId: e.target.value })} className={field}>
                {entities.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1.5 text-sm font-medium text-ink-700">
              Employee number (optional)
              <input value={v.employeeNumber} onChange={(e) => set({ employeeNumber: e.target.value })} maxLength={40} className={field} />
            </label>
            <label className="flex flex-col gap-1.5 text-sm font-medium text-ink-700">
              Email (optional)
              <input type="email" value={v.email} onChange={(e) => set({ email: e.target.value })} className={field} />
            </label>
            <label className="flex flex-col gap-1.5 text-sm font-medium text-ink-700">
              Job title (optional)
              <input value={v.jobTitle} onChange={(e) => set({ jobTitle: e.target.value })} maxLength={80} className={field} />
            </label>
            <label className="flex flex-col gap-1.5 text-sm font-medium text-ink-700">
              Department (optional)
              <input value={v.department} onChange={(e) => set({ department: e.target.value })} maxLength={80} className={field} />
            </label>
            <label className="flex flex-col gap-1.5 text-sm font-medium text-ink-700">
              Started on
              <input type="date" value={v.hireDate} onChange={(e) => set({ hireDate: e.target.value })} className={field} />
              <span className="text-xs font-normal text-ink-500">Pay is scaled by days worked in the first month.</span>
            </label>
            <label className="flex flex-col gap-1.5 text-sm font-medium text-ink-700">
              Left on (optional)
              <input type="date" value={v.terminationDate} onChange={(e) => set({ terminationDate: e.target.value })} className={field} />
              <span className="text-xs font-normal text-ink-500">Pay stops after this date. Their history stays.</span>
            </label>
            <label className="flex flex-col gap-1.5 text-sm font-medium text-ink-700 sm:col-span-2">
              Rent paid in a year (optional)
              <input type="number" min="0" step="0.01" inputMode="decimal" value={v.annualRent} onChange={(e) => set({ annualRent: e.target.value })} className={`${field} max-w-xs text-right tabular-nums`} />
              <span className="text-xs font-normal text-ink-500">Used for rent relief on income tax, within the cap set in your rules.</span>
            </label>
          </div>
        </section>

        <section className="space-y-4 rounded-2xl border border-ink-100 bg-white p-5 shadow-subtle">
          <div>
            <h2 className="text-[0.9375rem] font-semibold text-ink-900">Monthly pay</h2>
            <p className="mt-0.5 text-xs text-ink-500">Amounts per month. The ticks decide how each item is treated for tax and pension.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {PRESETS.map((p) => (
              <button key={p.label} type="button" onClick={() => set({ payItems: [...v.payItems, p.make()] })} className="inline-flex items-center gap-1 rounded-full border border-ink-200 bg-white px-3 py-1 text-xs font-medium text-ink-700 hover:border-accent-300 hover:bg-accent-50 hover:text-accent-700">
                <Plus className="h-3 w-3" />
                {p.label}
              </button>
            ))}
          </div>
          {v.payItems.length === 0 && <p className="rounded-lg bg-ink-50 px-4 py-3 text-sm text-ink-500">Add at least a basic salary to start.</p>}
          <ul className="space-y-3">
            {v.payItems.map((i) => (
              <li key={i.id} className="rounded-xl border border-ink-100 p-3">
                <div className="grid grid-cols-12 items-center gap-2">
                  <input value={i.name} onChange={(e) => setItem(i.id, { name: e.target.value })} maxLength={60} aria-label="Pay item name" className={`${field} col-span-12 sm:col-span-5`} />
                  <select value={i.kind} onChange={(e) => setItem(i.id, { kind: e.target.value as "earning" | "deduction" })} aria-label="Type" className={`${field} col-span-6 sm:col-span-3`}>
                    <option value="earning">Earning</option>
                    <option value="deduction">Deduction</option>
                  </select>
                  <input type="number" min="0" step="0.01" inputMode="decimal" value={i.amount} onChange={(e) => setItem(i.id, { amount: e.target.value })} aria-label="Amount per month" placeholder="0.00" className={`${field} col-span-5 text-right tabular-nums sm:col-span-3`} />
                  <button type="button" aria-label={`Remove ${i.name}`} onClick={() => set({ payItems: v.payItems.filter((x) => x.id !== i.id) })} className="col-span-1 flex h-10 items-center justify-center rounded-lg text-ink-400 hover:bg-ink-50 hover:text-status-exception">
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
                <div className="mt-2.5 flex flex-wrap gap-x-5 gap-y-1.5">
                  {i.kind === "earning" ? (
                    <>
                      <Check checked={i.taxable} onChange={(x) => setItem(i.id, { taxable: x })} label="Taxable" hint="Counts toward income tax" />
                      <Check checked={i.pensionable} onChange={(x) => setItem(i.id, { pensionable: x })} label="Counts toward pension" hint="Included in the pension base" />
                      <Check checked={i.basic} onChange={(x) => setItem(i.id, { basic: x })} label="Is the basic salary" hint="The base for the housing fund" />
                    </>
                  ) : (
                    <Check checked={i.reducesTax} onChange={(x) => setItem(i.id, { reducesTax: x })} label="Reduces taxable pay" hint="For example a recognised insurance premium" />
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>

        {error && (
          <p role="alert" className="rounded-lg border border-status-exception/20 bg-status-exceptionBg px-4 py-3 text-sm text-status-exception">
            {error}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <Button loading={pending} disabled={!v.fullName.trim() || !v.hireDate} onClick={submit}>
            {v.id ? "Save changes" : "Add employee"}
          </Button>
          <Link href="/payroll/employees" className="text-sm font-medium text-ink-600 hover:text-ink-900">
            Cancel
          </Link>
          {v.id && canDelete && (
            <button
              type="button"
              disabled={pending}
              onClick={() => {
                if (!window.confirm("Delete this employee? This only works for someone who has never been paid.")) return;
                startTransition(async () => {
                  const res = await deleteEmployee(v.id!);
                  if (res.error) setError(res.error);
                  else router.push("/payroll/employees");
                });
              }}
              className="ml-auto text-sm font-medium text-ink-500 hover:text-status-exception"
            >
              Delete employee
            </button>
          )}
        </div>
      </div>

      <aside className="lg:sticky lg:top-4 lg:self-start">
        <section className="rounded-2xl border border-ink-100 bg-white p-5 shadow-subtle">
          <h2 className="text-[0.9375rem] font-semibold text-ink-900">Estimated payslip</h2>
          <p className="mt-0.5 text-xs text-ink-500">A full month, under {entity?.name ?? "this entity"}&apos;s current rules.</p>
          {preview && preview.grossCents > 0 ? (
            <dl className="mt-4 space-y-2 text-sm">
              <div className="flex justify-between">
                <dt className="text-ink-600">Gross pay</dt>
                <dd className="tabular-nums text-ink-900">{money(preview.grossCents)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-ink-600">Income tax (PAYE)</dt>
                <dd className="tabular-nums text-ink-900">− {money(preview.payeCents)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-ink-600">Pension (employee)</dt>
                <dd className="tabular-nums text-ink-900">− {money(preview.pensionEmployeeCents)}</dd>
              </div>
              {preview.nhfCents > 0 && (
                <div className="flex justify-between">
                  <dt className="text-ink-600">Housing fund</dt>
                  <dd className="tabular-nums text-ink-900">− {money(preview.nhfCents)}</dd>
                </div>
              )}
              {preview.otherDeductionsCents > 0 && (
                <div className="flex justify-between">
                  <dt className="text-ink-600">Other deductions</dt>
                  <dd className="tabular-nums text-ink-900">− {money(preview.otherDeductionsCents)}</dd>
                </div>
              )}
              <div className="flex justify-between border-t border-ink-100 pt-2 text-base font-semibold">
                <dt className="text-ink-900">Net pay</dt>
                <dd className="tabular-nums text-ink-900">{money(preview.netCents)}</dd>
              </div>
              <div className="flex justify-between pt-1 text-xs text-ink-500">
                <dt>Cost to the employer</dt>
                <dd className="tabular-nums">{money(preview.employerCostCents)}</dd>
              </div>
              {preview.warnings.map((w) => (
                <p key={w} className="rounded-lg bg-status-pendingBg px-3 py-2 text-xs text-ink-800">
                  {w}
                </p>
              ))}
            </dl>
          ) : (
            <p className="mt-4 text-sm text-ink-500">Enter pay amounts to see the estimate.</p>
          )}
        </section>
      </aside>
    </div>
  );
}
