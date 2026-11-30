"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { approvePayrollRun, deletePayrollRun, preparePayrollJournal, recalculatePayrollRun } from "@/lib/actions/payroll";
import { ACTION_BUTTON, ACTION_BUTTON_PRIMARY } from "@/components/ui/action-styles";

/** What can be done with a payroll run at its current stage. */
export function RunActions({
  runId,
  status,
  journalEntryId,
  canPrepare,
  canApprove,
}: {
  runId: string;
  status: "draft" | "approved" | "journaled";
  journalEntryId: string | null;
  canPrepare: boolean;
  canApprove: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [note, setNote] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);

  const run = (work: () => Promise<{ error?: string }>, ok?: string, after?: () => void) => {
    setNote(null);
    startTransition(async () => {
      const res = await work();
      if (res.error) setNote({ tone: "bad", text: res.error });
      else {
        if (ok) setNote({ tone: "ok", text: ok });
        after?.();
        router.refresh();
      }
    });
  };

  return (
    <div className="flex flex-col items-end gap-2 print:hidden">
      <div className="flex flex-wrap items-center justify-end gap-2">
        {status === "draft" && canPrepare && (
          <button type="button" disabled={pending} className={ACTION_BUTTON} onClick={() => run(() => recalculatePayrollRun(runId), "Recalculated from the employees' current pay.")}>
            Recalculate
          </button>
        )}
        {status === "draft" && canApprove && (
          <button
            type="button"
            disabled={pending}
            className={ACTION_BUTTON_PRIMARY}
            onClick={() => {
              if (!window.confirm("Approve this payroll run? Once approved it can't be changed.")) return;
              run(() => approvePayrollRun(runId), "Approved.");
            }}
          >
            Approve run
          </button>
        )}
        {status === "approved" && canApprove && (
          <button type="button" disabled={pending} className={ACTION_BUTTON_PRIMARY} onClick={() => run(() => preparePayrollJournal(runId), "Journal entry prepared as a draft.")}>
            Prepare journal entry
          </button>
        )}
        {status === "journaled" && journalEntryId && (
          <Link href={`/journal-entries/${journalEntryId}`} className={ACTION_BUTTON_PRIMARY}>
            Open the journal entry
          </Link>
        )}
        {status === "draft" && canPrepare && (
          <button
            type="button"
            disabled={pending}
            className="text-sm font-medium text-ink-500 hover:text-status-exception"
            onClick={() => {
              if (!window.confirm("Delete this draft payroll run?")) return;
              run(() => deletePayrollRun(runId), undefined, () => router.push("/payroll"));
            }}
          >
            Delete draft
          </button>
        )}
      </div>
      {note && <p className={`max-w-md text-right text-sm ${note.tone === "ok" ? "text-status-matched" : "text-status-exception"}`}>{note.text}</p>}
    </div>
  );
}
