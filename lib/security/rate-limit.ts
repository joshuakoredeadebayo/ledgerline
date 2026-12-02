import "server-only";
import { headers } from "next/headers";
import { createAdminClient } from "@/lib/supabase/admin";
import { interpretRate, limiterKey, type RateResult } from "@/lib/security/rate-limit-core";

/** The caller's IP address as seen by the hosting platform (it sets these headers; a visitor can't choose them). */
export async function clientIp(): Promise<string> {
  const h = await headers();
  const forwarded = h.get("x-vercel-forwarded-for") ?? h.get("x-real-ip") ?? h.get("x-forwarded-for") ?? "";
  return forwarded.split(",")[0]?.trim() || "unknown";
}

/**
 * Counts an attempt and says whether it is allowed: at most `limit` attempts per `windowSeconds` for this key.
 * The counting happens in one atomic database statement, so it holds across all servers. Used for sign-in, sign-up,
 * password changes and password reset. If the limiter isn't set up yet (the SQL update hasn't been run), attempts are
 * allowed rather than locking everyone out, and the problem is written to the server log.
 */
export async function rateLimit(bucket: string, key: string, limit: number, windowSeconds: number): Promise<RateResult> {
  try {
    const admin = createAdminClient() as any;
    const { data, error } = await admin.rpc("rate_limit_hit", { p_key: limiterKey(bucket, key), p_limit: limit, p_window_seconds: windowSeconds });
    if (error) {
      console.error("[rate-limit] could not check:", error.code ?? error.message);
      return { ok: true, retryAfter: 0 };
    }
    return interpretRate(Array.isArray(data) ? data[0] : data);
  } catch (err) {
    console.error("[rate-limit] could not check:", err instanceof Error ? err.message : "unknown error");
    return { ok: true, retryAfter: 0 };
  }
}
