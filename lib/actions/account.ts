"use server";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { checkPassword } from "@/lib/security/password";
import { rateLimit } from "@/lib/security/rate-limit";
import { tooManyMessage } from "@/lib/security/rate-limit-core";
import { getCurrentMembership } from "@/lib/actions/membership";

export type AccountActionState = { error?: string; success?: string } | null;

const passwordSchema = z
  .object({
    currentPassword: z.string().min(1, "Enter your current password."),
    newPassword: z.string().min(10, "Use at least 10 characters.").max(128, "Use at most 128 characters."),
    confirmPassword: z.string(),
  })
  .refine((v) => v.newPassword === v.confirmPassword, { message: "The new passwords don't match.", path: ["confirmPassword"] })
  .refine((v) => v.newPassword !== v.currentPassword, { message: "Choose a password you haven't used just now.", path: ["newPassword"] });

export async function changePassword(_prev: AccountActionState, formData: FormData): Promise<AccountActionState> {
  const membership = await getCurrentMembership();
  if (!membership) return { error: "Not signed in." };

  const parsed = passwordSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the details and try again." };

  const problem = checkPassword(parsed.data.newPassword, { email: membership.email });
  if (problem) return { error: problem };

  // Guessing the current password through this form is limited the same way as signing in.
  const limited = await rateLimit("password-change", membership.userId, 8, 900);
  if (!limited.ok) return { error: tooManyMessage(limited.retryAfter) };

  const supabase = (await createClient()) as any;

  // Re-check the current password so a borrowed, unlocked session can't quietly lock the owner out.
  const { error: verifyError } = await supabase.auth.signInWithPassword({
    email: membership.email,
    password: parsed.data.currentPassword,
  });
  if (verifyError) return { error: "Your current password is incorrect." };

  const { error } = await supabase.auth.updateUser({ password: parsed.data.newPassword });
  if (error) return { error: "That password was not accepted. Choose a longer, less predictable one." };
  // Anyone else signed in with the old password is signed out.
  await supabase.auth.signOut({ scope: "others" });

  await supabase.from("audit_log").insert({
    organization_id: membership.organizationId,
    actor_id: membership.userId,
    action: "account.password_changed",
    target_table: "users",
    target_id: membership.userId,
    before: null,
    after: null,
  });

  return { success: "Password updated." };
}
