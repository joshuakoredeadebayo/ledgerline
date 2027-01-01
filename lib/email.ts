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

/** The key as Resend expects it: spaces and line breaks removed, and any quotation marks pasted around it taken off. */
export function cleanApiKey(raw: string | undefined): string {
  return (raw ?? "").trim().replace(/^["'“”‘’]+|["'“”‘’]+$/g, "").trim();
}

/**
 * A plain-language problem with how the key looks, or null if it looks right. It only describes the shape (for example
 * "doesn't start with re_"); the key itself is never shown or returned.
 */
export function apiKeyProblem(raw: string | undefined): string | null {
  const key = cleanApiKey(raw);
  if (!key) return null;
  if (/\s/.test(key)) return "The key has a space or line break in the middle. Copy it again from Resend as one piece.";
  if (!key.startsWith("re_")) return "Resend API keys start with “re_”, and this one doesn't. Check that you pasted the API key (from Resend, API Keys) and not something else.";
  if (key.length < 20) return "This key looks too short to be complete. Copy it again from Resend.";
  return null;
}

export function emailConfig(env: Env = process.env): EmailConfig {
  const apiKey = cleanApiKey(env.RESEND_API_KEY);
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
  const apiKey = cleanApiKey(env.RESEND_API_KEY);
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
