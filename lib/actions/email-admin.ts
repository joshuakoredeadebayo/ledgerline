"use server";

import { revalidatePath } from "next/cache";
import { getCurrentMembership } from "@/lib/actions/membership";
import { assertPermission } from "@/lib/permissions";
import { createAdminClient } from "@/lib/supabase/admin";
import { emailConfig } from "@/lib/email";
import { deliverOutbox, queueEmails } from "@/lib/email-outbox";
import { testEmail } from "@/lib/email-templates";
import { getSiteUrl } from "@/lib/site-url";
import { rateLimit } from "@/lib/security/rate-limit";
import { tooManyMessage } from "@/lib/security/rate-limit-core";

export type EmailAdminResult = { ok: boolean; message: string };

/** Sends a test message to the person pressing the button, so they can see for themselves that email works. */
export async function sendTestEmail(): Promise<EmailAdminResult> {
  const membership = await getCurrentMembership();
  if (!membership) return { ok: false, message: "Not signed in." };
  assertPermission(membership.role, "org.manage_members");

  const cfg = emailConfig();
  if (!cfg.configured) return { ok: false, message: "Email isn't set up yet. Add RESEND_API_KEY in Vercel (see docs/EMAIL-SETUP.md), redeploy, and try again." };

  const limited = await rateLimit("test-email", membership.userId, 5, 3600);
  if (!limited.ok) return { ok: false, message: tooManyMessage(limited.retryAfter) };

  const message = testEmail({ organizationName: membership.organizationName, sandbox: cfg.sandbox, link: `${await getSiteUrl()}/settings/organization` });
  const admin = createAdminClient() as any;
  const ids = await queueEmails(admin, [{ organizationId: membership.organizationId, kind: "test", toEmail: membership.email, toUserId: membership.userId, ...message, dedupeKey: null }]);
  const result = await deliverOutbox(admin, { ids });
  revalidatePath("/settings/organization");
  const outcome = result.outcomes[0];
  if (outcome?.ok) return { ok: true, message: `Test email sent to ${membership.email}. Check your inbox (and the spam folder).` };
  return { ok: false, message: `The test email couldn't be sent: ${outcome?.error ?? "unknown problem"}` };
}

/** Puts this organization's failed emails back in the queue and tries them now. */
export async function retryFailedEmails(): Promise<EmailAdminResult> {
  const membership = await getCurrentMembership();
  if (!membership) return { ok: false, message: "Not signed in." };
  assertPermission(membership.role, "org.manage_members");
  if (!emailConfig().configured) return { ok: false, message: "Email isn't set up yet, so nothing can be sent." };

  const admin = createAdminClient() as any;
  const { data: failed } = await admin.from("email_outbox").select("id").eq("organization_id", membership.organizationId).eq("status", "failed").limit(100);
  const ids = ((failed ?? []) as { id: string }[]).map((r) => r.id);
  if (ids.length === 0) return { ok: true, message: "There are no failed emails to retry." };

  await admin.from("email_outbox").update({ attempts: 0, next_attempt_at: new Date().toISOString(), last_error: null }).in("id", ids);
  const result = await deliverOutbox(admin, { ids });
  revalidatePath("/settings/organization");
  revalidatePath("/settings/members");
  return {
    ok: result.failed === 0,
    message: result.failed === 0 ? `Sent ${result.sent} email${result.sent === 1 ? "" : "s"}.` : `Sent ${result.sent}; ${result.failed} still couldn't be sent. The reasons are listed below.`,
  };
}
