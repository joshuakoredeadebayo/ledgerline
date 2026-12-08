"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Plus, Trash2 } from "lucide-react";
import { createPayrollAccounts, savePayrollSettings } from "@/lib/actions/payroll";
import { PAYROLL_ACCOUNT_ROLES } from "@/lib/payroll";
import { NIGERIA_2026_RULES, type RulesJson } from "@/lib/payroll-defaults";
import { Button } from "@/components/ui/button";

const field = "h-10 w-full rounded-lg border border-ink-200 bg-white px-3 text-sm text-ink-900 focus:border-accent-500 focus:outline-none focus:ring-1 focus:ring-accent-500 disabled:bg-ink-50 disabled:text-ink-500";

interface AccountOption {
  id: string;
  name: string;
  code: string | null;
  type: string;
}

function Num({ label, hint, value, onChange, disabled, suffix }: { label: string; hint?: string; value: number; onChange: (n: number) => void; disabled: boolean; suffix?: string }) {
  return (
    <label className="flex flex-col gap-1.5 text-sm font-medium text-ink-700">
      {label}
      <div className="flex items-center gap-2">
        <input type="number" min="0" step="0.01" inputMode="decimal" value={Number.isFinite(value) ? value : 0} disabled={disabled} onChange={(e) => onChange(Number(e.target.value))} className={`${field} text-right tabular-nums`} />
        {suffix && <span className="text-sm font-normal text-ink-500">{suffix}</span>}
      </div>
      {hint && <span className="text-xs font-normal text-ink-500">{hint}</span>}
    </label>
  );
}

/** The statutory rules and the accounts payroll posts to, for one entity. Only owners and controllers can change them. */
export function PayrollSettingsForm({
  entityId,
  initialRules,
  initialAccounts,
  accountOptions,
  canEdit,
}: {
  entityId: string;
  initialRules: RulesJson;
  initialAccounts: Record<string, string>;
  accountOptions: AccountOption[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [rules, setRules] = useState<RulesJson>(initialRules);
  const [accounts, setAccounts] = useState<Record<string, string>>(initialAccounts);
  const [message, setMessage] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);
  const setRule = (patch: Partial<RulesJson>) => {
    setRules((r) => ({ ...r, ...patch }));
    setMessage(null);
  };
  const setBand = (i: number, patch: Partial<RulesJson["bands"][number]>) => setRule({ bands: rules.bands.map((b, idx) => (idx === i ? { ...b, ...patch } : b)) });

  return (
    <div className="space-y-6">
      <section className="space-y-5 rounded-2xl border border-ink-100 bg-white p-6 shadow-subtle">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-[0.9375rem] font-semibold text-ink-900">Income tax bands</h2>
            <p className="mt-0.5 max-w-2xl text-xs text-ink-500">
              Tax on a year&apos;s taxable pay. These start at Nigeria&apos;s rules from 2026. Check them with a tax adviser and change them here whenever the law changes; each payroll run keeps the rules it used.
            </p>
          </div>
          {canEdit && (
            <button type="button" onClick={() => setRules(NIGERIA_2026_RULES)} className="text-xs font-medium text-accent-600 hover:text-accent-700">
              Reset to the Nigerian starting rules
            </button>
          )}
        </div>
        <div className="overflow-hidden rounded-xl border border-ink-100">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-ink-100 bg-ink-50 text-left text-xs font-semibold text-accent-700">
                <th className="px-4 py-2.5">Taxable pay up to (per year)</th>
                <th className="px-3 py-2.5">Tax rate</th>
                <th className="w-10" />
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-100">
              {rules.bands.map((b, i) => {
                const last = i === rules.bands.length - 1;
                return (
                  <tr key={i}>
                    <td className="px-4 py-2.5">
                      {last ? (
                        <span className="text-ink-600">Everything above {rules.bands[i - 1] ? Number(rules.bands[i - 1]!.upTo).toLocaleString() : "0"}</span>
                      ) : (
                        <input type="number" min="0" step="0.01" value={b.upTo ?? 0} disabled={!canEdit} onChange={(e) => setBand(i, { upTo: Number(e.target.value) })} className={`${field} max-w-[14rem] text-right tabular-nums`} />
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex items-center gap-2">
                        <input type="number" min="0" max="100" step="0.01" value={b.ratePercent} disabled={!canEdit} onChange={(e) => setBand(i, { ratePercent: Number(e.target.value) })} className={`${field} max-w-[7rem] text-right tabular-nums`} />
                        <span className="text-ink-500">%</span>
                      </div>
                    </td>
                    <td className="pr-3">
                      {canEdit && rules.bands.length > 1 && (
                        <button
                          type="button"
                          aria-label="Remove band"
                          onClick={() => {
                            const next = rules.bands.filter((_, idx) => idx !== i);
                            next[next.length - 1] = { ...next[next.length - 1]!, upTo: null };
                            setRule({ bands: next });
                          }}
                          className="rounded p-1.5 text-ink-400 hover:bg-ink-50 hover:text-status-exception"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {canEdit && (
          <button
            type="button"
            onClick={() => {
              const bands = [...rules.bands];
              const lastUpTo = Number(bands[bands.length - 2]?.upTo ?? 0);
              bands.splice(bands.length - 1, 0, { upTo: lastUpTo + 1_000_000, ratePercent: Number(bands[bands.length - 1]?.ratePercent ?? 25) });
              setRule({ bands });
            }}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-accent-600 hover:text-accent-700"
          >
            <Plus className="h-3.5 w-3.5" />
            Add a band
          </button>
        )}
      </section>

      <section className="space-y-5 rounded-2xl border border-ink-100 bg-white p-6 shadow-subtle">
        <h2 className="text-[0.9375rem] font-semibold text-ink-900">Contributions and reliefs</h2>
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
          <Num label="Employee pension" suffix="%" value={rules.pensionEmployeePercent} disabled={!canEdit} onChange={(n) => setRule({ pensionEmployeePercent: n })} hint="Of the pensionable items" />
          <Num label="Employer pension" suffix="%" value={rules.pensionEmployerPercent} disabled={!canEdit} onChange={(n) => setRule({ pensionEmployerPercent: n })} hint="Of the pensionable items" />
          <Num label="Housing fund (NHF)" suffix="%" value={rules.nhfPercent} disabled={!canEdit} onChange={(n) => setRule({ nhfPercent: n })} hint="Of basic salary. 0 switches it off." />
          <Num label="NSITF (employer)" suffix="%" value={rules.nsitfPercent} disabled={!canEdit} onChange={(n) => setRule({ nsitfPercent: n })} hint="Of gross pay. 0 if it doesn't apply to you." />
          <Num label="ITF (employer)" suffix="%" value={rules.itfPercent} disabled={!canEdit} onChange={(n) => setRule({ itfPercent: n })} hint="Of gross pay. 0 if it doesn't apply to you." />
          <Num label="Rent relief" suffix="%" value={rules.rentReliefPercent} disabled={!canEdit} onChange={(n) => setRule({ rentReliefPercent: n })} hint="Of rent paid in the year" />
          <Num label="Rent relief cap (per year)" value={rules.rentReliefCap} disabled={!canEdit} onChange={(n) => setRule({ rentReliefCap: n })} />
          <Num label="No income tax at or below (per month)" value={rules.minimumWageExemptMonthly} disabled={!canEdit} onChange={(n) => setRule({ minimumWageExemptMonthly: n })} hint="The minimum wage. 0 switches it off." />
        </div>
      </section>

      <section className="space-y-4 rounded-2xl border border-ink-100 bg-white p-6 shadow-subtle">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-[0.9375rem] font-semibold text-ink-900">Accounts payroll posts to</h2>
            <p className="mt-0.5 text-xs text-ink-500">Pay is posted as a journal entry: costs on one side, and what is owed to staff and each authority on the other.</p>
          </div>
          {canEdit && (
            <button
              type="button"
              disabled={pending}
              className="text-sm font-medium text-accent-600 hover:text-accent-700 disabled:opacity-50"
              onClick={() =>
                startTransition(async () => {
                  const res = await createPayrollAccounts(entityId);
                  if (res.error) setMessage({ tone: "bad", text: res.error });
                  else {
                    setAccounts(res.accounts ?? {});
                    setMessage({ tone: "ok", text: "Created the missing accounts and selected them." });
                    router.refresh();
                  }
                })
              }
            >
              Create the accounts for me
            </button>
          )}
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {PAYROLL_ACCOUNT_ROLES.map((r) => (
            <label key={r.role} className="flex flex-col gap-1.5 text-sm font-medium text-ink-700">
              {r.label}
              <select
                value={accounts[r.role] ?? ""}
                disabled={!canEdit}
                onChange={(e) => {
                  setAccounts((a) => ({ ...a, [r.role]: e.target.value }));
                  setMessage(null);
                }}
                className={field}
              >
                <option value="">Choose {r.type === "expense" ? "an expense" : "a liability"} account…</option>
                {accountOptions
                  .filter((a) => a.type === r.type)
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.code ? `${a.code} · ` : ""}
                      {a.name}
                    </option>
                  ))}
              </select>
            </label>
          ))}
        </div>
      </section>

      {canEdit ? (
        <div className="flex items-center gap-3">
          <Button
            loading={pending}
            onClick={() =>
              startTransition(async () => {
                const res = await savePayrollSettings({ entityId, accounts, rules });
                setMessage(res.error ? { tone: "bad", text: res.error } : { tone: "ok", text: "Saved. New payroll runs use these rules." });
                if (!res.error) router.refresh();
              })
            }
          >
            Save rules and accounts
          </Button>
          {message && <span className={`text-sm ${message.tone === "ok" ? "text-status-matched" : "text-status-exception"}`}>{message.text}</span>}
        </div>
      ) : (
        <p className="text-sm text-ink-500">Only an owner or controller can change these.</p>
      )}
    </div>
  );
}
