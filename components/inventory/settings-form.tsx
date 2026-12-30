"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { createInventoryAccounts, saveInventorySettings } from "@/lib/actions/inventory";
import { INVENTORY_ACCOUNT_ROLES, type InventoryAccountRole } from "@/lib/inventory";
import { Button } from "@/components/ui/button";

const field = "h-10 w-full rounded-lg border border-ink-200 bg-white px-3 text-sm text-ink-900 focus:border-accent-500 focus:outline-none focus:ring-1 focus:ring-accent-500 disabled:bg-ink-50 disabled:text-ink-500";

type Accounts = Partial<Record<InventoryAccountRole, string>>;

/** The accounts inventory posts to, and whether received stock is posted too. */
export function InventorySettingsForm({
  entityId,
  initialAccounts,
  initialPostReceipts,
  accountOptions,
  canEdit,
}: {
  entityId: string;
  initialAccounts: Accounts;
  initialPostReceipts: boolean;
  accountOptions: { id: string; name: string; code: string | null; type: string }[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [accounts, setAccounts] = useState<Accounts>(initialAccounts);
  const [postReceipts, setPostReceipts] = useState(initialPostReceipts);
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  return (
    <div className="space-y-6">
      <section className="space-y-4 rounded-2xl border border-ink-100 bg-white p-6 shadow-subtle">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-[15px] font-semibold text-ink-900">Accounts inventory posts to</h2>
            <p className="mt-0.5 max-w-2xl text-xs text-ink-500">When you post a month, the cost of what you sold is moved out of Inventory into Cost of goods sold, and counts go to Stock adjustments.</p>
          </div>
          {canEdit && (
            <button
              type="button"
              disabled={pending}
              className="text-sm font-medium text-accent-600 hover:text-accent-700 disabled:opacity-50"
              onClick={() =>
                startTransition(async () => {
                  const res = await createInventoryAccounts(entityId);
                  if (res.error) setMessage({ ok: false, text: res.error });
                  else {
                    setAccounts(res.accounts ?? {});
                    setMessage({ ok: true, text: "Created the missing accounts and selected them." });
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
          {INVENTORY_ACCOUNT_ROLES.map((r) => (
            <label key={r.role} className="flex flex-col gap-1.5 text-sm font-medium text-ink-700">
              {r.label}
              <select value={accounts[r.role] ?? ""} disabled={!canEdit} onChange={(e) => { setAccounts((a) => ({ ...a, [r.role]: e.target.value })); setMessage(null); }} className={field}>
                <option value="">Choose an account…</option>
                {accountOptions.filter((a) => r.types.includes(a.type)).map((a) => (
                  <option key={a.id} value={a.id}>{a.code ? `${a.code} · ` : ""}{a.name}</option>
                ))}
              </select>
            </label>
          ))}
        </div>
      </section>

      <section className="space-y-2 rounded-2xl border border-ink-100 bg-white p-6 shadow-subtle">
        <h2 className="text-[15px] font-semibold text-ink-900">Stock you receive</h2>
        <label className="flex items-start gap-3 text-sm text-ink-800">
          <input type="checkbox" checked={postReceipts} disabled={!canEdit} onChange={(e) => { setPostReceipts(e.target.checked); setMessage(null); }} className="mt-0.5 h-4 w-4 rounded border-ink-300 text-accent-500" />
          <span>
            Also post received stock to the books
            <span className="block text-xs text-ink-500">Leave this OFF if you already record purchases in your accounting system (for example as bills in QuickBooks), or the same purchase would be counted twice. Turn it on to have Ledgerline debit Inventory and credit the clearing account above.</span>
          </span>
        </label>
      </section>

      {canEdit ? (
        <div className="flex items-center gap-3">
          <Button
            loading={pending}
            onClick={() =>
              startTransition(async () => {
                const res = await saveInventorySettings({ entityId, accounts, postReceipts });
                setMessage(res.error ? { ok: false, text: res.error } : { ok: true, text: "Saved." });
                if (!res.error) router.refresh();
              })
            }
          >
            Save settings
          </Button>
          {message && <span className={`text-sm ${message.ok ? "text-status-matched" : "text-status-exception"}`}>{message.text}</span>}
        </div>
      ) : (
        <p className="text-sm text-ink-500">Only an owner or controller can change these.</p>
      )}
    </div>
  );
}
