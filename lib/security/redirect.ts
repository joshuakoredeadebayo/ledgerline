/**
 * Only ever send people to a page inside this app. A "where to go next" value that arrives in a link or form could be
 * set by an attacker to point at a look-alike site, so anything that isn't a plain in-app path is replaced.
 */
export function safeNextPath(value: string | null | undefined, fallback = "/dashboard"): string {
  if (typeof value !== "string" || value.length === 0 || value.length > 500) return fallback;
  if (!value.startsWith("/")) return fallback; // no other schemes or hosts
  if (value.startsWith("//") || value.startsWith("/\\")) return fallback; // protocol-relative URLs go to another host
  if (/[\u0000-\u001f\\]/.test(value)) return fallback; // control characters and backslashes
  if (/^\/(?:[a-z][a-z0-9+.-]*:)/i.test(value)) return fallback;
  return value;
}
