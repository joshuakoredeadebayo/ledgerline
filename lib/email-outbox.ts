import "server-only";
import { after } from "next/server";
import { emailConfig, sendEmail, type SendOutcome } from "@/lib/email";

/**
 * The email outbox: every email is saved first, then sent, so a failure is never lost.
 *
 *  - queueEmails saves them (a repeated dedupe key is ignored, so the same email is never queued twice);
 *  - deliverOutbox sends what is due: it claims each row before sending (two overlapping runs can't send the same
 *    email), records the result, and for a failure that could clear up (busy service, network, setup in progress)
 *    schedules another try after 5 minutes, 30 minutes, 2 hours, 6 hours and 24 hours before giving up;
 *  - if email isn't configured yet, nothing is attempted and everything stays waiting.
 */

export const MAX_ATTEMPTS = 5;
export const BACKOFF_MINUTES = [5, 30, 120, 360, 1440];
const STALE_SENDING_MINUTES = 10;

export interface QueueInput {
  organizationId: string | null;
  kind: "invitation" | "welcome" | "notification" | "member" | "test";
  refId?: string | null;
  toEmail: string;
  toUserId?: string | null;
  subject: string;
  html: string;
  text: string;
  dedupeKey?: string | null;
}

/** Saves emails to send. Returns the ids of the ones actually queued (duplicates by key are skipped). */
export async function queueEmails(admin: any, inputs: QueueInput[]): Promise<string[]> {
  if (inputs.length === 0) return [];
  const rows = inputs.map((i) => ({
    organization_id: i.organizationId,
    kind: i.kind,
    ref_id: i.refId ?? null,
    to_email: i.toEmail.trim().toLowerCase(),
    to_user_id: i.toUserId ?? null,
    subject: i.subject.slice(0, 300),
    html: i.html,
    text_body: i.text,
    dedupe_key: i.dedupeKey ?? null,
  }));
  const ids: string[] = [];
  for (let start = 0; start < rows.length; start += 200) {
    const part = rows.slice(start, start + 200);
    const { data, error } = await admin.from("email_outbox").upsert(part, { onConflict: "dedupe_key", ignoreDuplicates: true }).select("id");
    if (error) {
      console.error("[email] could not queue:", error.code ?? error.message);
      continue;
    }
    for (const r of (data ?? []) as { id: string }[]) ids.push(r.id);
  }
  return ids;
}

export interface DeliveryResult {
  sent: number;
  failed: number;
  /** Failed, but will be tried again automatically. */
  willRetry: number;
  /** Email isn't set up, so nothing was attempted. */
  notConfigured: boolean;
  /** One entry per email attempted (so a caller sending a single email can show its outcome). */
  outcomes: { id: string; ok: boolean; error?: string; retryable?: boolean }[];
}

interface Deps {
  send?: (input: { to: string; subject: string; html: string; text: string; idempotencyKey?: string }) => Promise<SendOutcome>;
  now?: () => number;
  configured?: boolean;
}

/** Sends the emails that are due (or the ones named in `ids`). Safe to run from several places at once. */
export async function deliverOutbox(
  admin: any,
  opts: { ids?: string[]; limit?: number; deadlineAt?: number; concurrency?: number } = {},
  deps: Deps = {}
): Promise<DeliveryResult> {
  const result: DeliveryResult = { sent: 0, failed: 0, willRetry: 0, notConfigured: false, outcomes: [] };
  const configured = deps.configured ?? emailConfig().configured;
  if (!configured) {
    result.notConfigured = true;
    return result;
  }
  const send = deps.send ?? ((input) => sendEmail(input));
  const clock = deps.now ?? (() => Date.now());
  const now = new Date(clock()).toISOString();
  const stale = new Date(clock() - STALE_SENDING_MINUTES * 60_000).toISOString();

  let q = admin.from("email_outbox").select("id, to_email, subject, html, text_body, status, attempts").lt("attempts", MAX_ATTEMPTS);
  if (opts.ids && opts.ids.length > 0) {
    q = q.in("id", opts.ids).in("status", ["pending", "failed", "sending"]);
  } else {
    // Due now (waiting, or failed with a retry time that has come), or stuck "sending" for too long.
    q = q.or(`and(status.in.(pending,failed),next_attempt_at.lte.${now}),and(status.eq.sending,locked_at.lt.${stale})`);
  }
  const { data: due, error } = await q.order("next_attempt_at", { ascending: true }).limit(opts.limit ?? 50);
  if (error) {
    console.error("[email] could not read the outbox:", error.code ?? error.message);
    return result;
  }

  const rows = (due ?? []) as { id: string; to_email: string; subject: string; html: string; text_body: string; status: string; attempts: number }[];
  const concurrency = Math.max(1, opts.concurrency ?? 5);

  const process = async (row: (typeof rows)[number]) => {
    // Claim it: only one runner can move this row from its current state to "sending".
    const { data: claimed } = await admin
      .from("email_outbox")
      .update({ status: "sending", locked_at: new Date(clock()).toISOString() })
      .eq("id", row.id)
      .eq("status", row.status)
      .eq("attempts", row.attempts)
      .select("id");
    if (!claimed || claimed.length === 0) return; // someone else has it

    const outcome = await send({ to: row.to_email, subject: row.subject, html: row.html, text: row.text_body, idempotencyKey: row.id });
    const attempts = row.attempts + 1;
    if (outcome.ok) {
      await admin
        .from("email_outbox")
        .update({ status: "sent", sent_at: new Date(clock()).toISOString(), provider_id: outcome.id, attempts, last_error: null, next_attempt_at: null, locked_at: null })
        .eq("id", row.id);
      result.sent++;
      result.outcomes.push({ id: row.id, ok: true });
      return;
    }
    const again = outcome.retryable && attempts < MAX_ATTEMPTS;
    const wait = BACKOFF_MINUTES[Math.min(attempts - 1, BACKOFF_MINUTES.length - 1)]!;
    await admin
      .from("email_outbox")
      .update({
        status: "failed",
        attempts,
        last_error: outcome.error.slice(0, 500),
        next_attempt_at: again ? new Date(clock() + wait * 60_000).toISOString() : null,
        locked_at: null,
      })
      .eq("id", row.id);
    result.failed++;
    if (again) result.willRetry++;
    result.outcomes.push({ id: row.id, ok: false, error: outcome.error, retryable: again });
  };

  for (let i = 0; i < rows.length; i += concurrency) {
    if (opts.deadlineAt !== undefined && clock() >= opts.deadlineAt) break;
    await Promise.all(rows.slice(i, i + concurrency).map((r) => process(r).catch((e) => console.error("[email] delivery error:", e instanceof Error ? e.message : e))));
  }
  return result;
}

/**
 * Sends the named emails right after the response has gone back to the person (so a slow email service never slows
 * the page). If that isn't possible here, it sends straight away instead. Anything that doesn't go is retried later.
 */
export function scheduleDelivery(admin: any, ids: string[]): void {
  if (ids.length === 0) return;
  const run = () => deliverOutbox(admin, { ids }).then(() => undefined, (e) => console.error("[email] scheduled delivery failed:", e instanceof Error ? e.message : e));
  try {
    after(run);
  } catch {
    void run();
  }
}
