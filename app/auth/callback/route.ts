import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { safeNextPath } from "@/lib/security/redirect";

/**
 * Where the link in a password-reset email lands. It swaps the one-time code in the link for a session, then sends
 * the person on to a page inside this app. An expired or already-used link goes back to the reset form with a notice.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const next = safeNextPath(url.searchParams.get("next"), "/dashboard");

  if (code && code.length <= 200) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) return NextResponse.redirect(new URL(next, url.origin));
  }
  return NextResponse.redirect(new URL("/forgot-password?expired=1", url.origin));
}
