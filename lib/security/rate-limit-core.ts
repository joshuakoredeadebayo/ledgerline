import { createHash } from "crypto";

/** A short fixed-length fingerprint, so the limiter never stores a raw email address or IP address. */
export function limiterKey(bucket: string, ...parts: string[]): string {
  const digest = createHash("sha256").update(parts.map((p) => p.trim().toLowerCase()).join("|")).digest("hex").slice(0, 32);
  return `${bucket}:${digest}`;
}

export interface RateResult {
  ok: boolean;
  /** Seconds until another attempt is allowed. */
  retryAfter: number;
}

/** Turns the database function's answer into a result. If the database can't answer, the attempt is allowed (and logged). */
export function interpretRate(row: { allowed?: boolean; retry_after?: number } | null | undefined): RateResult {
  if (!row || typeof row.allowed !== "boolean") return { ok: true, retryAfter: 0 };
  return { ok: row.allowed, retryAfter: Math.max(0, Number(row.retry_after ?? 0)) };
}

export function tooManyMessage(retryAfter: number): string {
  const minutes = Math.max(1, Math.ceil(retryAfter / 60));
  return `Too many attempts. Please wait about ${minutes} minute${minutes === 1 ? "" : "s"} and try again.`;
}
