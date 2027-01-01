"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { MailCheck, MailWarning } from "lucide-react";
import { retryFailedEmails, sendTestEmail } from "@/lib/actions/email-admin";
import { ACTION_BUTTON } from "@/components/ui/action-styles";

export interface EmailStatusData {
  configured: boolean;
  /** A problem with how the saved key looks (never the key itself), or null. */
  keyProblem: string | null;
  /** The names of the settings to change (supplied by the server; this file never mentions them itself). */
  keyName: string;
  fromName: string;
  from: string;
  sandbox: boolean;
  /** Emails in the last 7 days, by status. */
  counts: Record<string, number>;
  failures: { id: string; to: string; kind: string; error: string | null; attempts: number; when: string }[];
}

const COUNT_LABELS: [string, string][] = [
  ["delivered", "Delivered"],
  ["sent", "Sent"],
  ["pending", "Waiting"],
  ["failed", "Failed"],
  ["bounced", "Bounced"],
];

/** Whether email is set up, how recent emails went, and buttons to test it and retry failures (owners and admins). */
export function EmailStatusCard({ data }: { data: EmailStatusData }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const run = (work: () => Promise<{ ok: boolean; message: string }>) =>
    startTransition(async () => {
      setNote(null);
      const res = await work();
      setNote({ ok: res.ok, text: res.message });
      router.refresh();
    });

  const failed = (data.counts.failed ?? 0) + (data.counts.bounced ?? 0);

  return (
    <section className="rounded-2xl border border-ink-100 bg-white p-5 shadow-subtle">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-[15px] font-semibold text-ink-900">
            {data.configured ? <MailCheck className="h-4 w-4 text-status-matched" /> : <MailWarning className="h-4 w-4 text-status-exception" />}
            Email
          </h2>
          <p className="mt-0.5 text-xs text-ink-500">Invitations, welcome messages and notifications are sent from here. Every email is saved first and retried if it fails.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={pending} className={ACTION_BUTTON} onClick={() => run(sendTestEmail)}>
            Send a test email to me
          </button>
          {failed > 0 && (
            <button type="button" disabled={pending} className={ACTION_BUTTON} onClick={() => run(retryFailedEmails)}>
              Retry failed emails
            </button>
          )}
        </div>
      </div>

      {data.configured && data.keyProblem && (
        <p role="alert" className="mt-4 rounded-lg bg-status-exceptionBg px-3 py-2.5 text-sm text-status-exception">
          <span className="font-medium">Check the email key.</span> {data.keyProblem}
        </p>
      )}

      {!data.configured ? (
        <p className="mt-4 rounded-lg bg-status-exceptionBg px-3 py-2.5 text-sm text-status-exception">
          <span className="font-medium">Not set up.</span> Add <span className="font-medium">{data.keyName}</span> (and <span className="font-medium">{data.fromName}</span>) in Vercel, under Settings, Environment Variables, then redeploy. Until then, invitations
          show a link to copy and send yourself, and notifications appear only in the app.
        </p>
      ) : data.sandbox ? (
        <p className="mt-4 rounded-lg bg-status-pendingBg px-3 py-2.5 text-sm text-ink-800">
          <span className="font-medium">Test mode.</span> Email is sent from Resend&apos;s shared test address, which only delivers to the Resend account owner. To email your team, verify your own domain in Resend and set{" "}
          <span className="font-medium">{data.fromName}</span> (for example <span className="font-medium">Ledgerline &lt;notifications@yourdomain.com&gt;</span>).
        </p>
      ) : (
        <p className="mt-4 text-sm text-ink-700">
          Sending from <span className="font-medium text-ink-900">{data.from}</span>.
        </p>
      )}

      <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-5">
        {COUNT_LABELS.map(([key, label]) => (
          <div key={key} className="rounded-xl bg-ink-50 px-3 py-2.5">
            <dt className="text-xs text-ink-500">{label}</dt>
            <dd className={`text-lg font-semibold tabular-nums ${(key === "failed" || key === "bounced") && (data.counts[key] ?? 0) > 0 ? "text-status-exception" : "text-ink-900"}`}>{data.counts[key] ?? 0}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-1.5 text-xs text-ink-400">Last 7 days.</p>

      {note && <p className={`mt-3 text-sm ${note.ok ? "text-status-matched" : "text-status-exception"}`}>{note.text}</p>}

      {data.failures.length > 0 && (
        <div className="mt-4">
          <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-ink-500">Recent problems</h3>
          <ul className="divide-y divide-ink-100 rounded-xl border border-ink-100 text-sm">
            {data.failures.map((f) => (
              <li key={f.id} className="px-3 py-2.5">
                <p className="font-medium text-ink-900">
                  {f.to} <span className="text-xs font-normal text-ink-500">· {f.kind} · {f.when}</span>
                </p>
                <p className="text-xs text-status-exception">{f.error ?? "Could not be sent."}</p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
