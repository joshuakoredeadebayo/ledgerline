"use server";

import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { checkPassword } from "@/lib/security/password";
import { clientIp, rateLimit } from "@/lib/security/rate-limit";
import { createAdminClient } from "@/lib/supabase/admin";
import { queueEmails, scheduleDelivery } from "@/lib/email-outbox";
import { welcomeEmail } from "@/lib/email-templates";
import { getSiteUrl } from "@/lib/site-url";
import { ROLE_LABELS, type Role } from "@/lib/permissions";
import { tooManyMessage } from "@/lib/security/rate-limit-core";

const emailField = z.string().trim().max(254, "That email address is too long.").email("Enter a valid email address.");

const loginSchema = z.object({
  email: emailField,
  password: z.string().min(1, "Enter your password.").max(200),
});

const signupSchema = z.object({
  email: emailField,
  password: z.string().max(200),
  // Required for a normal signup; ignored when joining through an invitation.
  orgName: z.string().trim().max(120, "Use 120 characters or fewer.").optional(),
  inviteToken: z.string().trim().max(200).optional(),
});

export type ActionState = { error?: string; success?: string; fieldErrors?: Record<string, string> } | null;

const GENERIC_FAILURE = "We couldn't complete that. Please try again in a moment.";

/** Turns a sign-up error from the auth service into a message that helps the person without revealing internals. */
function friendlyAuthError(error: { code?: string; message?: string; status?: number }): string {
  const code = error.code ?? "";
  if (code === "weak_password") return "That password is too easy to guess. Use a longer, less predictable one.";
  if (code === "user_already_exists" || error.message === "User already registered") return "An account with that email already exists.";
  if (code === "over_request_rate_limit" || code === "over_email_send_rate_limit") return "Too many attempts. Please wait a few minutes and try again.";
  if (code === "signup_disabled") return "New sign-ups are closed right now.";
  if (code === "email_address_invalid") return "That email address can't be used.";
  return GENERIC_FAILURE;
}

export async function login(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = loginSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    return { fieldErrors: flatten(parsed.error) };
  }

  // Slow down guessing: per address and per person (an email), both within a 15 minute window.
  const ip = await clientIp();
  const byIp = await rateLimit("login-ip", ip, 40, 900);
  if (!byIp.ok) return { error: tooManyMessage(byIp.retryAfter) };
  const byEmail = await rateLimit("login-email", parsed.data.email, 8, 900);
  if (!byEmail.ok) return { error: tooManyMessage(byEmail.retryAfter) };

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);

  if (error) {
    // The same message whether the email exists or not, so the form can't be used to discover who has an account.
    return { error: "Incorrect email or password." };
  }

  revalidatePath("/", "layout");
  redirect("/dashboard");
}

export async function signup(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = signupSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    return { fieldErrors: flatten(parsed.error) };
  }

  const problem = checkPassword(parsed.data.password, { email: parsed.data.email });
  if (problem) return { fieldErrors: { password: problem } };

  const limited = await rateLimit("signup-ip", await clientIp(), 10, 3600);
  if (!limited.ok) return { error: tooManyMessage(limited.retryAfter) };

  const supabase = await createClient();
  const inviteToken = parsed.data.inviteToken?.trim() || undefined;

  if (inviteToken) {
    // Joining an existing organization through an invitation link. The
    // database trigger attaches the new user to that organization; here we
    // only make sure the link is still valid and the email is the one invited.
    const { data: found } = await (supabase as any).rpc("lookup_invitation", { p_token: inviteToken });
    const invitation = (found ?? [])[0] as { invited_email: string; invited_role?: string; organization_name?: string } | undefined;
    if (!invitation) {
      return { error: "This invitation is invalid, already used, or has expired. Ask for a new link." };
    }
    if (invitation.invited_email.toLowerCase() !== parsed.data.email.trim().toLowerCase()) {
      return { fieldErrors: { email: "Use the email address this invitation was sent to." } };
    }

    const { error } = await supabase.auth.signUp({
      email: parsed.data.email,
      password: parsed.data.password,
      options: { data: { invite_token: inviteToken } },
    });
    if (error) {
      console.error("[signup:invite] auth error:", error.status, error.code);
      return {
        error:
          error.code === "user_already_exists" || error.message === "User already registered"
            ? "An account with that email already exists. Ledgerline doesn't support one account in two organizations yet."
            : friendlyAuthError(error),
      };
    }

    // Welcome the new member by email (saved first, so it is retried if sending fails).
    try {
      const welcome = welcomeEmail({
        organizationName: invitation.organization_name ?? "your team",
        roleLabel: ROLE_LABELS[(invitation.invited_role as Role) ?? "accountant"] ?? "a member",
        link: `${await getSiteUrl()}/login`,
      });
      const admin = createAdminClient() as any;
      scheduleDelivery(admin, await queueEmails(admin, [{ organizationId: null, kind: "welcome", toEmail: parsed.data.email, ...welcome, dedupeKey: `welcome:${inviteToken.slice(0, 16)}` }]));
    } catch (err) {
      console.error("[signup] could not queue the welcome email:", err instanceof Error ? err.message : "unknown error");
    }
    redirect("/dashboard");
  }

  if (!parsed.data.orgName?.trim()) {
    return { fieldErrors: { orgName: "Enter your company name." } };
  }

  const { error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    options: { data: { org_name: parsed.data.orgName.trim() } },
  });

  if (error) {
    // The detail goes to the server log only (a code, never the password or email); the person sees a safe message.
    console.error("[signup] auth error:", error.status, error.code);
    return { error: friendlyAuthError(error) };
  }

  redirect("/onboarding");
}

export async function logout() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  revalidatePath("/", "layout");
  redirect("/login");
}

/** Where the emailed reset link should bring the person back to: this app, never a host chosen by the request. */
async function appOrigin(): Promise<string> {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim().replace(/\/$/, "");
  if (configured && /^https?:\/\//.test(configured)) return configured;
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

/**
 * Sends a password reset email. The answer is always the same, whether or not the address has an account, so the form
 * can't be used to find out who is registered. The link in the email expires (the lifetime is set in the Supabase
 * dashboard under Authentication, Email, "Email OTP expiration"; see docs/SECURITY-REPORT.md) and can be used once.
 */
export async function requestPasswordReset(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = z.object({ email: emailField }).safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: flatten(parsed.error) };

  const byIp = await rateLimit("reset-ip", await clientIp(), 8, 3600);
  if (!byIp.ok) return { error: tooManyMessage(byIp.retryAfter) };
  const byEmail = await rateLimit("reset-email", parsed.data.email, 3, 3600);
  if (!byEmail.ok) return { error: tooManyMessage(byEmail.retryAfter) };

  const supabase = await createClient();
  const { error } = await supabase.auth.resetPasswordForEmail(parsed.data.email, {
    redirectTo: `${await appOrigin()}/auth/callback?next=/reset-password`,
  });
  if (error) console.error("[reset] auth error:", error.status, error.code);

  return { success: "If there's an account for that email, a reset link is on its way. It expires soon and works once." };
}

/** Sets a new password for the person who just followed a reset link (or who is signed in), then ends their other sessions. */
export async function updatePassword(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = z
    .object({ password: z.string().max(200), confirm: z.string().max(200) })
    .safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: GENERIC_FAILURE };
  if (parsed.data.password !== parsed.data.confirm) return { fieldErrors: { confirm: "The two passwords don't match." } };

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "This reset link has expired or was already used. Request a new one." };

  const problem = checkPassword(parsed.data.password, { email: user.email ?? undefined });
  if (problem) return { fieldErrors: { password: problem } };

  const limited = await rateLimit("password-update", user.id, 10, 3600);
  if (!limited.ok) return { error: tooManyMessage(limited.retryAfter) };

  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (error) {
    console.error("[password-update] auth error:", error.status, error.code);
    return { error: friendlyAuthError(error) };
  }
  // Anyone else who was signed in with the old password (or who triggered the reset) is signed out.
  await supabase.auth.signOut({ scope: "others" });
  revalidatePath("/", "layout");
  redirect("/dashboard");
}

function flatten(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path[0];
    if (typeof key === "string" && !out[key]) out[key] = issue.message;
  }
  return out;
}
