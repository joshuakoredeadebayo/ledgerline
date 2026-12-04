/**
 * Turns what QuickBooks sent back into a sentence a person can act on. The raw reply is a block of JSON that is no
 * use to anyone and can reveal more than it should, so it is never shown.
 */
export function describeQuickBooksError(raw: unknown, fallback = "Could not reach QuickBooks."): string {
  const text = typeof raw === "string" ? raw : raw instanceof Error ? raw.message : "";
  if (!text) return fallback;

  // The code is shown after the sentence, so it can be quoted if you need to ask for help.
  const code = text.match(/errorCode=(\d+)/)?.[1] ?? text.match(/"code"\s*:\s*"(\d+)"/)?.[1] ?? text.match(/QuickBooks query failed:\s*(\d{3})/)?.[1];
  const withCode = (sentence: string) => (code ? `${sentence} (QuickBooks code ${code})` : sentence);

  if (/003100|ApplicationAuthorizationFailed|"code"\s*:\s*"3100"/.test(text)) {
    return withCode("QuickBooks no longer accepts the connection used for this entity (it may have been disconnected or replaced). Open Manage next to QuickBooks and reconnect it, then try again.");
  }
  if (/AuthenticationFailed|\b401\b|invalid_grant|refresh token/i.test(text)) {
    return withCode("The QuickBooks sign-in has expired. Reconnect QuickBooks, then try again.");
  }
  if (/ThrottleExceeded|\b429\b/.test(text)) return withCode("QuickBooks is busy. Wait a minute and try again.");
  if (/\b5\d\d\b/.test(text.slice(0, 60)) || /ServiceUnavailable/i.test(text)) return withCode("QuickBooks is having a problem on its side. Try again in a few minutes.");
  return withCode("QuickBooks returned an error. Try again, and if it keeps happening, reconnect QuickBooks.");
}
