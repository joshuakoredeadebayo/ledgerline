import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { parseEmailEvent, verifySvixSignature } from "@/lib/email-webhook";

/**
 * Resend calls this when an email is delivered or bounces, so the Email status card and the invitation list show
 * what really happened. It is public (Resend has no login), so every request is checked against the signing secret
 * (RESEND_WEBHOOK_SECRET) before anything is read from it. Without the secret it refuses everything.
 */
export async function POST(request: Request) {
  const secret = process.env.RESEND_WEBHOOK_SECRET;
  if (!secret) return NextResponse.json({ error: "Webhook signing secret isn't configured." }, { status: 503 });

  const body = await request.text();
  const ok = verifySvixSignature({
    secret,
    id: request.headers.get("svix-id"),
    timestamp: request.headers.get("svix-timestamp"),
    signature: request.headers.get("svix-signature"),
    body,
  });
  if (!ok) return NextResponse.json({ error: "Invalid signature." }, { status: 400 });

  let payload: unknown;
  try {
    payload = JSON.parse(body);
  } catch {
    return NextResponse.json({ error: "Invalid body." }, { status: 400 });
  }

  const event = parseEmailEvent(payload);
  if (!event) return NextResponse.json({ ok: true, ignored: true });

  const admin = createAdminClient() as any;
  const patch =
    event.status === "delivered"
      ? { status: "delivered", delivered_at: new Date().toISOString() }
      : { status: "bounced", last_error: event.detail };
  // A late "delivered" never overwrites a bounce.
  let q = admin.from("email_outbox").update(patch).eq("provider_id", event.providerId);
  if (event.status === "delivered") q = q.neq("status", "bounced");
  const { error } = await q;
  if (error) {
    console.error("[resend webhook] could not update:", error.code ?? error.message);
    return NextResponse.json({ error: "Could not record the event." }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
