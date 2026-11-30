"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Plus } from "lucide-react";
import { createPayrollRun } from "@/lib/actions/payroll";
import { Modal, ModalContent, ModalTrigger } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { PRIMARY_LINK } from "@/components/layout/page-header";

const field = "h-10 w-full rounded-lg border border-ink-200 bg-white px-3 text-sm text-ink-900 focus:border-accent-500 focus:outline-none focus:ring-1 focus:ring-accent-500";

export function NewRunDialog({ entities }: { entities: { id: string; name: string }[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [entityId, setEntityId] = useState(entities[0]?.id ?? "");
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  return (
    <Modal open={open} onOpenChange={setOpen}>
      <ModalTrigger asChild>
        <button type="button" className={PRIMARY_LINK}>
          <Plus className="h-4 w-4" />
          New payroll run
        </button>
      </ModalTrigger>
      <ModalContent title="New payroll run" description="Works out everyone's pay for the month. It stays a draft until you approve it.">
        <div className="space-y-4">
          <label className="flex flex-col gap-1.5 text-sm font-medium text-ink-700">
            Entity
            <select value={entityId} onChange={(e) => setEntityId(e.target.value)} className={field}>
              {entities.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1.5 text-sm font-medium text-ink-700">
            Month
            <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} className={field} />
          </label>
          {error && <p className="text-sm text-status-exception">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              loading={pending}
              disabled={!entityId || !month}
              onClick={() =>
                startTransition(async () => {
                  setError(null);
                  const res = await createPayrollRun({ entityId, month });
                  if (res.error) setError(res.error);
                  else router.push(`/payroll/runs/${res.id}`);
                })
              }
            >
              Work out the pay
            </Button>
          </div>
        </div>
      </ModalContent>
    </Modal>
  );
}
