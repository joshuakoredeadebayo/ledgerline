"use server";

import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getCurrentMembership } from "@/lib/actions/membership";
import { getSiteUrl } from "@/lib/site-url";
import { assertPermission, ROLE_LABELS, type Role } from "@/lib/permissions";
import { createAdminClient } from "@/lib/supabase/admin";
import { deliverOutbox, queueEmails, scheduleDelivery } from "@/lib/email-outbox";
import { invitationEmail, memberRemovedEmail, memberRoleChangedEmail } from "@/lib/email-templates";

export type MemberActionState = {
  error?: string;
  success?: string;
  inviteLink?: string;
  /** What happened to the invitation email, so the form can say so plainly. */
  emailStatus?: "sent" | "not_configured" | "failed";
} | null;

const fmtExpiry = (iso: string) =>
  new Date(iso).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });

// Which roles each manager may hand out. The database has the final say
// (see guard_member_changes in migration 0008), this keeps the UI honest.
const CAN_INVITE: Partial<Record<Role, Role[]>> = {
  owner: ["admin", "controller", "accountant", "auditor"],
  admin: ["controller", "accountant", "auditor"],
};
const CAN_ASSIGN: Partial<Record<Role, Role[]>> = {
  owner: ["owner", "admin", "controller", "accountant", "auditor"],
  admin: ["controller", "accountant", "auditor"],
};

const inviteSchema = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email address."),
  role: z.enum(["admin", "controller", "accountant", "auditor"]),
});

async function logAudit(
  supabase: any,
  organizationId: string,
  actorId: string,
  action: string,
  targetTable: string,
  targetId: string | null,
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null
) {
  await supabase.from("audit_log").insert({
    organization_id: organizationId,
    actor_id: actorId,
    action,
    target_table: targetTable,
    target_id: targetId,
    before,
    after,
  });
}

async function loadRoster(supabase: any, organizationId: string) {
  const { data } = await supabase.rpc("list_org_members", { p_org: organizationId });
  return (data ?? []) as { user_id: string; email: string; role: Role; joined_at: string | null }[];
}

type InviteEmailOutcome = { status: "sent" | "not_configured" | "failed"; error?: string; willRetry?: boolean };

/**
 * Saves the invitation email in the outbox and sends it straight away, so the person inviting sees what happened.
 * If email isn't set up yet it stays waiting and goes out as soon as it is; if sending fails and could work later,
 * it is retried automatically.
 */
async function emailInvitation(opts: { organizationId: string; invitationId: string; email: string; message: { subject: string; html: string; text: string }; attempt: string }): Promise<InviteEmailOutcome> {
  const admin = createAdminClient() as any;
  const ids = await queueEmails(admin, [
    {
      organizationId: opts.organizationId,
      kind: "invitation",
      refId: opts.invitationId,
      toEmail: opts.email,
      subject: opts.message.subject,
      html: opts.message.html,
      text: opts.message.text,
      dedupeKey: `invite:${opts.invitationId}:${opts.attempt}`,
    },
  ]);
  if (ids.length === 0) return { status: "failed", error: "The email could not be saved to send." };
  const result = await deliverOutbox(admin, { ids });
  if (result.notConfigured) return { status: "not_configured" };
  const outcome = result.outcomes[0];
  if (outcome?.ok) return { status: "sent" };
  return { status: "failed", error: outcome?.error ?? "The email could not be sent.", willRetry: outcome?.retryable ?? false };
}

export async function inviteMember(_prev: MemberActionState, formData: FormData): Promise<MemberActionState> {
  const membership = await getCurrentMembership();
  if (!membership) return { error: "Not signed in." };
  assertPermission(membership.role, "org.manage_members");

  const parsed = inviteSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the details and try again." };
  const { email, role } = parsed.data;

  if (!(CAN_INVITE[membership.role] ?? []).includes(role)) {
    return { error: `Your role can't invite someone as ${role}.` };
  }

  const supabase = (await createClient()) as any;

  const roster = await loadRoster(supabase, membership.organizationId);
  if (roster.some((m) => m.email.toLowerCase() === email)) {
    return { error: "That person is already a member of this organization." };
  }

  const token = randomBytes(24).toString("hex");
  const { data: invitation, error } = await supabase
    .from("organization_invitations")
    .insert({
      organization_id: membership.organizationId,
      email,
      role,
      token,
      invited_by: membership.userId,
    })
    .select("id, expires_at")
    .single();

  if (error) {
    if (error.code === "23505") {
      return { error: "There is already an open invitation for that email. Copy its link below, or revoke it first." };
    }
    return { error: error.message };
  }

  await logAudit(supabase, membership.organizationId, membership.userId, "member.invited", "organization_invitations", invitation.id, null, { email, role });

  revalidatePath("/settings/members");
  const link = `${await getSiteUrl()}/signup?invite=${token}`;

  const message = invitationEmail({
    organizationName: membership.organizationName,
    inviterEmail: membership.email,
    roleLabel: ROLE_LABELS[role],
    link,
    expiresOn: fmtExpiry(invitation.expires_at),
  });
  const result = await emailInvitation({ organizationId: membership.organizationId, invitationId: invitation.id, email, message, attempt: "1" });

  if (result.status === "sent") {
    return { success: `Invitation emailed to ${email}. You can also share this link yourself:`, inviteLink: link, emailStatus: "sent" };
  }
  if (result.status === "not_configured") {
    return { success: `Invitation created for ${email}. Email isn't set up yet, so it will go out automatically once it is. For now, send them this link:`, inviteLink: link, emailStatus: "not_configured" };
  }
  return {
    success: `Invitation created for ${email}, but the email couldn't be sent: ${result.error} ${result.willRetry ? "We'll keep trying automatically. " : ""}You can send them this link yourself:`,
    inviteLink: link,
    emailStatus: "failed",
  };
}

/** Sends the invitation email again for an open invitation (same link, same expiry). */
export async function resendInvitation(invitationId: string): Promise<{ error?: string; success?: string }> {
  const membership = await getCurrentMembership();
  if (!membership) return { error: "Not signed in." };
  assertPermission(membership.role, "org.manage_members");

  const supabase = (await createClient()) as any;
  const { data: invitation } = await supabase
    .from("organization_invitations")
    .select("id, email, role, token, expires_at")
    .eq("id", invitationId)
    .eq("organization_id", membership.organizationId)
    .is("accepted_at", null)
    .is("revoked_at", null)
    .gt("expires_at", new Date().toISOString())
    .maybeSingle();
  if (!invitation) return { error: "That invitation is no longer open." };

  const message = invitationEmail({
    organizationName: membership.organizationName,
    inviterEmail: membership.email,
    roleLabel: ROLE_LABELS[invitation.role as Role],
    link: `${await getSiteUrl()}/signup?invite=${invitation.token}`,
    expiresOn: fmtExpiry(invitation.expires_at),
  });
  const result = await emailInvitation({ organizationId: membership.organizationId, invitationId: invitation.id, email: invitation.email, message, attempt: String(Date.now()) });

  if (result.status === "not_configured") return { error: "Email isn't set up yet. It will go out automatically once it is, or copy the link and send it yourself." };
  if (result.status === "failed") return { error: `The email couldn't be sent: ${result.error}${result.willRetry ? " We'll keep trying automatically." : ""}` };

  await logAudit(supabase, membership.organizationId, membership.userId, "invitation.resent", "organization_invitations", invitationId, null, { email: invitation.email });
  revalidatePath("/settings/members");
  return { success: `Sent again to ${invitation.email}.` };
}

export async function revokeInvitation(invitationId: string): Promise<{ error?: string }> {
  const membership = await getCurrentMembership();
  if (!membership) return { error: "Not signed in." };
  assertPermission(membership.role, "org.manage_members");

  const supabase = (await createClient()) as any;
  const { data: invitation } = await supabase
    .from("organization_invitations")
    .select("id, email, role")
    .eq("id", invitationId)
    .eq("organization_id", membership.organizationId)
    .is("accepted_at", null)
    .is("revoked_at", null)
    .maybeSingle();
  if (!invitation) return { error: "That invitation is no longer open." };

  const { error } = await supabase
    .from("organization_invitations")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", invitationId);
  if (error) return { error: error.message };

  await logAudit(supabase, membership.organizationId, membership.userId, "invitation.revoked", "organization_invitations", invitationId, { email: invitation.email, role: invitation.role }, null);
  revalidatePath("/settings/members");
  return {};
}

export async function changeMemberRole(userId: string, newRole: Role): Promise<{ error?: string }> {
  const membership = await getCurrentMembership();
  if (!membership) return { error: "Not signed in." };
  assertPermission(membership.role, "org.manage_members");

  if (userId === membership.userId) return { error: "You can't change your own role." };
  if (!(CAN_ASSIGN[membership.role] ?? []).includes(newRole)) {
    return { error: `Your role can't assign ${newRole}.` };
  }

  const supabase = (await createClient()) as any;
  const roster = await loadRoster(supabase, membership.organizationId);
  const target = roster.find((m) => m.user_id === userId);
  if (!target) return { error: "That member wasn't found." };
  if (target.role === newRole) return {};
  if (membership.role === "admin" && (target.role === "owner" || target.role === "admin")) {
    return { error: "Admins can't change the role of an owner or another admin." };
  }

  const { data: updated, error } = await supabase
    .from("organization_members")
    .update({ role: newRole })
    .eq("organization_id", membership.organizationId)
    .eq("user_id", userId)
    .select("id");
  if (error) return { error: error.message };
  if (!updated || updated.length === 0) return { error: "The role was not changed. You may not have permission." };

  await logAudit(supabase, membership.organizationId, membership.userId, "member.role_changed", "organization_members", updated[0].id, { email: target.email, role: target.role }, { email: target.email, role: newRole });

  // Tell the person (always, whatever their notification settings: their access just changed).
  const roleMessage = memberRoleChangedEmail({ organizationName: membership.organizationName, roleLabel: ROLE_LABELS[newRole], changedBy: membership.email, link: `${await getSiteUrl()}/dashboard` });
  const admin = createAdminClient() as any;
  scheduleDelivery(admin, await queueEmails(admin, [{ organizationId: membership.organizationId, kind: "member", toEmail: target.email, toUserId: userId, ...roleMessage, text: roleMessage.text, dedupeKey: null }]));

  revalidatePath("/settings/members");
  return {};
}

export async function removeMember(userId: string): Promise<{ error?: string }> {
  const membership = await getCurrentMembership();
  if (!membership) return { error: "Not signed in." };
  assertPermission(membership.role, "org.manage_members");

  if (userId === membership.userId) return { error: "You can't remove yourself." };

  const supabase = (await createClient()) as any;
  const roster = await loadRoster(supabase, membership.organizationId);
  const target = roster.find((m) => m.user_id === userId);
  if (!target) return { error: "That member wasn't found." };
  if (membership.role === "admin" && (target.role === "owner" || target.role === "admin")) {
    return { error: "Admins can't remove an owner or another admin." };
  }

  const { data: removed, error } = await supabase
    .from("organization_members")
    .delete()
    .eq("organization_id", membership.organizationId)
    .eq("user_id", userId)
    .select("id");
  if (error) return { error: error.message };
  if (!removed || removed.length === 0) return { error: "The member was not removed. You may not have permission." };

  await logAudit(supabase, membership.organizationId, membership.userId, "member.removed", "organization_members", removed[0].id, { email: target.email, role: target.role }, null);

  // Tell the person they no longer have access.
  const removedMessage = memberRemovedEmail({ organizationName: membership.organizationName, removedBy: membership.email });
  const adminClient = createAdminClient() as any;
  scheduleDelivery(adminClient, await queueEmails(adminClient, [{ organizationId: membership.organizationId, kind: "member", toEmail: target.email, toUserId: userId, ...removedMessage, dedupeKey: null }]));

  revalidatePath("/settings/members");
  return {};
}

const orgNameSchema = z.object({
  name: z.string().trim().min(1, "Enter an organization name.").max(80, "Keep the name under 80 characters."),
});

export async function updateOrganizationName(_prev: MemberActionState, formData: FormData): Promise<MemberActionState> {
  const membership = await getCurrentMembership();
  if (!membership) return { error: "Not signed in." };
  if (membership.role !== "owner") return { error: "Only an owner can rename the organization." };

  const parsed = orgNameSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the name and try again." };
  if (parsed.data.name === membership.organizationName) return { success: "No changes to save." };

  const supabase = (await createClient()) as any;
  const { data: updated, error } = await supabase
    .from("organizations")
    .update({ name: parsed.data.name })
    .eq("id", membership.organizationId)
    .select("id");
  if (error) return { error: error.message };
  if (!updated || updated.length === 0) return { error: "The name was not changed. You may not have permission." };

  await logAudit(supabase, membership.organizationId, membership.userId, "organization.renamed", "organizations", membership.organizationId, { name: membership.organizationName }, { name: parsed.data.name });
  revalidatePath("/", "layout");
  return { success: "Organization name updated." };
}
