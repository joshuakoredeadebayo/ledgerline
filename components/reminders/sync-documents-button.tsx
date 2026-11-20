"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { RefreshCw } from "lucide-react";
import { syncDocumentsNow } from "@/lib/actions/reminders";
import { ACTION_BUTTON } from "@/components/ui/action-styles";

/** Reads invoices and bills from QuickBooks now, instead of waiting for the daily run. */
export function SyncDocumentsButton({ canSync }: { canSync: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [note, setNote] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);
  if (!canSync) return null;

  return (
    <div className="flex flex-col items-end gap-1">
      <button
        type="button"
        disabled={pending}
        className={ACTION_BUTTON}
        onClick={() =>
          startTransition(async () => {
            setNote(null);
            const res = await syncDocumentsNow();
            if (res.error) setNote({ tone: "bad", text: res.error });
            else if (res.failed) setNote({ tone: "bad", text: `${res.failed} QuickBooks ${res.failed === 1 ? "company" : "companies"} couldn't be read. See below.` });
            else setNote({ tone: "ok", text: res.note ?? `Read ${res.documents?.toLocaleString()} invoice${res.documents === 1 ? "" : "s"} and bill${res.documents === 1 ? "" : "s"}.` });
            router.refresh();
          })
        }
      >
        <RefreshCw className={`h-4 w-4 ${pending ? "animate-spin" : ""}`} />
        {pending ? "Reading…" : "Read from QuickBooks"}
      </button>
      {note && <p className={`max-w-xs text-right text-xs ${note.tone === "ok" ? "text-status-matched" : "text-status-exception"}`}>{note.text}</p>}
    </div>
  );
}
