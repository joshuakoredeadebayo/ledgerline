"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { saveReminderSettings, type ReminderSettingsInput } from "@/lib/actions/reminders";
import { Button } from "@/components/ui/button";

function Toggle({ checked, onChange, disabled, label }: { checked: boolean; onChange: (v: boolean) => void; disabled: boolean; label: string }) {
  return (
    <label className={`relative inline-flex shrink-0 items-center ${disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer"}`}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="peer sr-only" aria-label={label} />
      <span className="h-6 w-11 rounded-full bg-ink-200 transition peer-checked:bg-accent-500 peer-focus-visible:ring-2 peer-focus-visible:ring-accent-500" />
      <span className="absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition peer-checked:translate-x-5" />
    </label>
  );
}

/** Which reminders the organization sends. Only owners and admins can change them. */
export function ReminderSettingsForm({ initial, canEdit }: { initial: ReminderSettingsInput; canEdit: boolean }) {
  const router = useRouter();
  const [v, setV] = useState(initial);
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);
  const set = (patch: Partial<ReminderSettingsInput>) => {
    setV((prev) => ({ ...prev, ...patch }));
    setMessage(null);
  };

  const rows: { key: keyof ReminderSettingsInput; title: string; hint: string }[] = [
    { key: "invoicesOverdue", title: "Overdue invoices", hint: "A weekly note while customers owe you past the due date." },
    { key: "billsDue", title: "Bills to pay", hint: "A weekly note about bills coming due, or already overdue." },
    { key: "budgets", title: "Budget limits", hint: "When an account reaches its warning level, and again when it passes its limit." },
    { key: "vat", title: "VAT returns", hint: "A week before a return is due, for entities registered for VAT." },
    { key: "tasks", title: "Overdue assigned items", hint: "To the person an exception or close task is assigned to, once it is past due." },
  ];

  return (
    <section className="space-y-5 rounded-2xl border border-ink-100 bg-white p-6 shadow-subtle">
      <div>
        <h2 className="text-[0.9375rem] font-semibold text-ink-900">What the organization is reminded about</h2>
        <p className="mt-0.5 text-xs text-ink-500">
          Reminders go to owners, controllers and accountants, each at most once for the same thing. Each person chooses whether they also arrive by email under My account.
        </p>
      </div>
      <ul className="divide-y divide-ink-100">
        {rows.map((r) => (
          <li key={r.key} className="flex items-start justify-between gap-4 py-3.5">
            <div>
              <p className="text-sm font-medium text-ink-900">{r.title}</p>
              <p className="text-xs text-ink-500">{r.hint}</p>
              {r.key === "billsDue" && v.billsDue && (
                <label className="mt-2 flex items-center gap-2 text-xs text-ink-600">
                  Warn
                  <select value={v.billDays} disabled={!canEdit} onChange={(e) => set({ billDays: Number(e.target.value) })} className="h-8 rounded-lg border border-ink-200 bg-white px-2 text-sm text-ink-800 focus:border-accent-500 focus:outline-none">
                    {[3, 7, 14, 21, 30].map((d) => (
                      <option key={d} value={d}>
                        {d} days
                      </option>
                    ))}
                  </select>
                  before a bill is due
                </label>
              )}
            </div>
            <Toggle checked={Boolean(v[r.key])} disabled={!canEdit} label={r.title} onChange={(on) => set({ [r.key]: on } as Partial<ReminderSettingsInput>)} />
          </li>
        ))}
      </ul>
      {!canEdit && <p className="text-xs text-ink-500">Only an owner or admin can change these.</p>}
      {canEdit && (
        <div className="flex items-center gap-3">
          <Button
            loading={pending}
            onClick={() =>
              startTransition(async () => {
                const res = await saveReminderSettings(v);
                setMessage(res.error ? { tone: "bad", text: res.error } : { tone: "ok", text: "Saved." });
                if (!res.error) router.refresh();
              })
            }
          >
            Save
          </Button>
          {message && <span className={`text-sm ${message.tone === "ok" ? "text-status-matched" : "text-status-exception"}`}>{message.text}</span>}
        </div>
      )}
    </section>
  );
}
