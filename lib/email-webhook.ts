import { createHmac, timingSafeEqual } from "crypto";

/**
 * Checks that a webhook really came from Resend (which signs its webhooks using the Svix standard), so nobody can
 * post fake "delivered" or "bounced" events to the public address.
 *
 * The signed text is `${id}.${timestamp}.${body}`, signed with the secret (the part after "whsec_", base64-decoded)
 * using HMAC-SHA256. The header can carry several signatures ("v1,abc v1,def"), and old messages are refused so a
 * captured request can't be replayed later.
 */
export function verifySvixSignature(opts: {
  secret: string;
  id: string | null;
  timestamp: string | null;
  signature: string | null;
  body: string;
  now?: number;
  toleranceSeconds?: number;
}): boolean {
  const { secret, id, timestamp, signature, body } = opts;
  if (!secret || !id || !timestamp || !signature) return false;

  const ts = Number(timestamp);
  const now = Math.floor((opts.now ?? Date.now()) / 1000);
  if (!Number.isFinite(ts) || Math.abs(now - ts) > (opts.toleranceSeconds ?? 300)) return false;

  let key: Buffer;
  try {
    key = Buffer.from(secret.startsWith("whsec_") ? secret.slice(6) : secret, "base64");
  } catch {
    return false;
  }
  if (key.length === 0) return false;

  const expected = createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest();
  for (const part of signature.split(" ")) {
    const [version, value] = part.split(",");
    if (version !== "v1" || !value) continue;
    let given: Buffer;
    try {
      given = Buffer.from(value, "base64");
    } catch {
      continue;
    }
    if (given.length === expected.length && timingSafeEqual(given, expected)) return true;
  }
  return false;
}

export type EmailEvent = { status: "delivered" | "bounced"; providerId: string; detail: string | null } | null;

/** The part of a Resend event this app cares about: delivered, or bounced/complained. Everything else is ignored. */
export function parseEmailEvent(payload: unknown): EmailEvent {
  const p = payload as { type?: string; data?: { email_id?: string; bounce?: { message?: string; type?: string; subType?: string } } } | null;
  const providerId = p?.data?.email_id;
  if (!p?.type || typeof providerId !== "string") return null;
  if (p.type === "email.delivered") return { status: "delivered", providerId, detail: null };
  if (p.type === "email.bounced") return { status: "bounced", providerId, detail: (p.data?.bounce?.message ?? p.data?.bounce?.type ?? "The address rejected the email.").slice(0, 300) };
  if (p.type === "email.complained") return { status: "bounced", providerId, detail: "The recipient marked it as spam." };
  return null;
}
