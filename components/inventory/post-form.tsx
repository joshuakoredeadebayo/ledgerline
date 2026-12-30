"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { createInventoryJournal } from "@/lib/actions/inventory";
import { Button } from "@/components/ui/button";

/** Turns the month's unposted stock movements into a draft journal entry. */
export function PostForm({ entityId, month, disabledReason }: { entityId: string; month: string; disabledReason: string | null }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [entryId, setEntryId] = useState<string | null>(null);

  if (entryId) {
    return (
      <p className="rounded-lg bg-status-matchedBg px-4 py-3 text-sm text-ink-800">
        The draft journal entry is ready.{" "}
        <Link href={`/journal-entries/${entryId}`} className="font-medium text-accent-700 hover:text-accent-800">
          Open it to check and post it
        </Link>
        .
      </p>
    );
  }
  return (
    <div className="space-y-2">
      <Button
        loading={pending}
        disabled={!!disabledReason}
        onClick={() =>
          startTransition(async () => {
            setError(null);
            const res = await createInventoryJournal({ entityId, month });
            if (res.error) setError(res.error);
            else {
              setEntryId(res.entryId ?? null);
              router.refresh();
            }
          })
        }
      >
        Create the draft journal entry
      </Button>
      {disabledReason && <p className="text-sm text-ink-500">{disabledReason}</p>}
      {error && <p role="alert" className="text-sm text-status-exception">{error}</p>}
    </div>
  );
}
