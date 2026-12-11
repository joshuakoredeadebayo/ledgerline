import { isEmailConfigured } from "@/lib/email";
import { queueEmails, scheduleDelivery } from "@/lib/email-outbox";
import { createAdminClient } from "@/lib/supabase/admin";
import { notificationEmail } from "@/lib/email-templates";
import { getSiteUrl } from "@/lib/site-url";

export type NotificationType = "assigned" | "review_requested" | "review_approved" | "review_changes" | "mention" | "reminder" | "system";
type EmailKind = "assignments" | "reviews" | "mentions" | "reminders" | "system";

const EMAIL_KIND: Record<NotificationType, EmailKind | null> = {
  assigned: "assignments",
  review_requested: "reviews",
  review_approved: "reviews",
  review_changes: "reviews",
  mention: "mentions",
  reminder: "reminders",
  system: "system",
};

export interface NotifyInput {
  organizationId: string;
  organizationName: string;
  actorId: string | null;
  recipientIds: string[];
  type: NotificationType;
  title: string;
  body?: string | null;
  /** A path inside the app, such as /reconciliation/…; turned into a full link for emails. */
  linkPath: string;
  dedupeKey?: string;
  /**
   * How to find email addresses when there is no signed-in user (the daily job). The member directory only
   * answers for a signed-in member, so the job passes `adminEmailResolver`.
   */
  resolveEmails?: (userIds: string[]) => Promise<Map<string, string>>;
}

/**
 * Tells people about something: an item in their in-app inbox, and, when email is set up and they
 * haven't turned it off, an email as well. Never notifies the person who caused the event, never
 * throws (a failed notification must not undo the real work), and with a dedupe key raises each
 * reminder once per person.
 */
export async function notify(supabase: any, input: NotifyInput): Promise<void> {
  try {
    const recipients = [...new Set(input.recipientIds)].filter((id) => id && id !== input.actorId);
    if (recipients.length === 0) return;

    const rows = recipients.map((userId) => ({
      organization_id: input.organizationId,
      user_id: userId,
      type: input.type,
      title: input.title.slice(0, 200),
      body: input.body?.slice(0, 500) ?? null,
      link_url: input.linkPath,
      dedupe_key: input.dedupeKey ?? null,
      created_by: input.actorId,
    }));

    const { data: inserted, error } = await supabase
      .from("notifications")
      .upsert(rows, { onConflict: "user_id,dedupe_key", ignoreDuplicates: true })
      .select("user_id");
    if (error) {
      console.error("[notify] could not save notifications:", error.message);
      return;
    }

    const kind = EMAIL_KIND[input.type];
    if (!kind || !isEmailConfigured()) return;

    // Only people whose notification was newly created get an email, so reminders don't repeat daily.
    const newlyNotified = new Set(((inserted ?? []) as { user_id: string }[]).map((r) => r.user_id));
    if (newlyNotified.size === 0) return;

    // Everyone is emailed unless they have switched that kind off. (If the newest preference column hasn't been added to
    // the database yet, the older ones still apply.)
    let { data: prefs, error: prefError } = await supabase
      .from("notification_preferences")
      .select("user_id, email_assignments, email_reviews, email_mentions, email_reminders, email_system")
      .in("user_id", [...newlyNotified]);
    if (prefError) {
      ({ data: prefs } = await supabase
        .from("notification_preferences")
        .select("user_id, email_assignments, email_reviews, email_mentions, email_reminders")
        .in("user_id", [...newlyNotified]));
    }
    const optedOut = new Set<string>();
    for (const p of (prefs ?? []) as any[]) if (p[`email_${kind}`] === false) optedOut.add(p.user_id);

    const { data: roster } = await supabase.rpc("list_org_members", { p_org: input.organizationId });
    const emailById = new Map<string, string>(((roster ?? []) as any[]).map((m) => [m.user_id, m.email]));
    // No signed-in user (the daily job): look the addresses up another way.
    const missing = [...newlyNotified].filter((id) => !emailById.has(id) && !optedOut.has(id));
    if (missing.length > 0 && input.resolveEmails) {
      for (const [id, email] of await input.resolveEmails(missing)) emailById.set(id, email);
    }

    const link = `${await getSiteUrl()}${input.linkPath}`;
    const message = notificationEmail({ title: input.title, body: input.body, link, organizationName: input.organizationName });
    const queued = [...newlyNotified]
      .filter((userId) => emailById.get(userId) && !optedOut.has(userId))
      .map((userId) => ({
        organizationId: input.organizationId,
        kind: "notification" as const,
        toEmail: emailById.get(userId)!,
        toUserId: userId,
        subject: message.subject,
        html: message.html,
        text: message.text,
        dedupeKey: input.dedupeKey ? `n:${input.dedupeKey}:${userId}` : null,
      }));
    // Saved to the outbox first (so it can be retried and its status seen), then sent after the page has responded.
    const admin = createAdminClient() as any;
    scheduleDelivery(admin, await queueEmails(admin, queued));
  } catch (err) {
    console.error("[notify] failed:", err);
  }
}

/** Looks up email addresses with the service client, a few at a time. Used only by the daily job. */
export function adminEmailResolver(admin: any): (userIds: string[]) => Promise<Map<string, string>> {
  return async (userIds) => {
    const out = new Map<string, string>();
    for (let i = 0; i < userIds.length; i += 5) {
      await Promise.all(
        userIds.slice(i, i + 5).map(async (id) => {
          try {
            const { data } = await admin.auth.admin.getUserById(id);
            if (data?.user?.email) out.set(id, data.user.email);
          } catch {
            // no address for this person: they just get the in-app notification
          }
        })
      );
    }
    return out;
  };
}
