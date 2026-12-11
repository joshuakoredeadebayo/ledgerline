/**
 * Transactional email through Resend's HTTP API (no extra package needed).
 *
 * Environment variables:
 *   RESEND_API_KEY      an API key from resend.com                              (required)
 *   EMAIL_FROM          the sender, e.g.  Ledgerline <notifications@yourdomain.com>
 *                       The domain must be verified in Resend. Without it, "test mode" is used (see below).
 *   EMAIL_REPLY_TO      where replies go (optional)
 *
 * TEST MODE: with no EMAIL_FROM, mail is sent from Resend's shared test address, and Resend only delivers it to the
 * email address of the Resend account itself. Real users need a verified domain. See docs/EMAIL-SETUP.md.
 *
 * To use another provider (Postmark, SendGrid, SES), only this file needs to change.
 */

export interface EmailConfig {
  configured: boolean;
  from: string;
  /** True when sending from Resend's shared test address (mail only reaches the Resend account owner). */
  sandbox: boolean;
  replyTo?: string;
}

type Env = Record<string, string | undefined>;

export function emailConfig(env: Env = process.env): EmailConfig {
  const apiKey = env.RESEND_API_KEY?.trim();
  const fromEnv = env.EMAIL_FROM?.trim();
  const from = fromEnv || "Ledgerline <onboarding@resend.dev>";
  return { configured: Boolean(apiKey), from, sandbox: !fromEnv || /@resend\.dev\b/i.test(from), replyTo: env.EMAIL_REPLY_TO?.trim() || undefined };
}

export const isEmailConfigured = () => emailConfig().configured;

export type SendOutcome = { ok: true; id: string | null } | { ok: false; retryable: boolean; error: string; status?: number };

/** Turns the email service's own error text into something a person can act on. */
export function friendlyEmailError(status: number | undefined, message: string): string {
  const m = message.toLowerCase();
  if (/only send testing emails to your own|own email address/.test(m)) {
    return "Email is in test mode, so it can only be sent to the Resend account owner's address. Verify your own domain in Resend and set EMAIL_FROM (see docs/EMAIL-SETUP.md).";
  }
  if (/domain is not verified|not verified|verify your domain/.test(m)) return "The sending domain isn't verified in Resend yet. Verify it, then try again (see docs/EMAIL-SETUP.md).";
  if (status === 401 || /api key is invalid|missing api key|restricted api key/.test(m)) return "The email service rejected the API key. Check RESEND_API_KEY.";
  if (status === 429) return "The email service is limiting how fast mail is sent. It will be tried again shortly.";
  if (status === 422 || /invalid.*(email|address)|`to`/.test(m)) return "That email address isn't valid.";
  return message.slice(0, 300) || `The email service returned status ${status ?? "unknown"}.`;
}

/**
 * Sends one email. Never throws. `retryable` says whether trying again later could help: network problems, the service
 * being busy or down, or a setup problem that may be fixed soon; a rejected address is not retryable.
 * The idempotency key makes a repeated request for the same email a no-op on the provider's side.
 */
export async function sendEmail(
  input: { to: string; subject: string; html: string; text: string; idempotencyKey?: string },
  deps: { fetch?: typeof fetch; env?: Env; timeoutMs?: number } = {}
): Promise<SendOutcome> {
  const env = deps.env ?? process.env;
  const cfg = emailConfig(env);
  const apiKey = env.RESEND_API_KEY?.trim();
  if (!cfg.configured || !apiKey) return { ok: false, retryable: true, error: "Email isn't set up yet (RESEND_API_KEY is missing)." };

  const doFetch = deps.fetch ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? 10_000);
  try {
    const res = await doFetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        ...(input.idempotencyKey ? { "Idempotency-Key": input.idempotencyKey } : {}),
      },
      body: JSON.stringify({
        from: cfg.from,
        to: [input.to],
        subject: input.subject,
        html: input.html,
        text: input.text,
        ...(cfg.replyTo ? { reply_to: cfg.replyTo } : {}),
      }),
      signal: controller.signal,
    });
    if (res.ok) {
      const body = await res.json().catch(() => null);
      return { ok: true, id: typeof body?.id === "string" ? body.id : null };
    }
    const body = await res.json().catch(() => null);
    const raw = String(body?.message ?? body?.error ?? "");
    const error = friendlyEmailError(res.status, raw);
    // Busy or down: try again. A bad key or unverified domain may be fixed soon: try again (the attempts are capped).
    // A rejected address or bad request will never work: don't.
    const retryable = res.status === 429 || res.status >= 500 || res.status === 401 || res.status === 403;
    console.error("[email] send failed:", res.status, raw.slice(0, 200));
    return { ok: false, retryable, error, status: res.status };
  } catch (err) {
    const aborted = (err as { name?: string })?.name === "AbortError";
    console.error("[email] could not reach the email service:", aborted ? "timed out" : (err as Error)?.message);
    return { ok: false, retryable: true, error: aborted ? "The email service took too long to answer." : "Could not reach the email service." };
  } finally {
    clearTimeout(timer);
  }
}
