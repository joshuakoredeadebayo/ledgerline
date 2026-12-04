/**
 * Turns an error from the bank-connection service (Plaid) into a sentence a person can act on, with its error code so
 * it can be quoted when asking for help. Only the code and Plaid's own error type are used. The request itself (which
 * contains the access token) is never shown or logged.
 */
export function describePlaidError(err: unknown, fallback = "Could not reach the bank service."): string {
  const data = (err as any)?.response?.data;
  const code: string | undefined = typeof data?.error_code === "string" ? data.error_code : undefined;
  if (!code) {
    const status = (err as any)?.response?.status;
    return status ? `${fallback} (status ${status})` : fallback;
  }
  const tag = ` (bank service code ${code})`;
  switch (code) {
    case "ITEM_LOGIN_REQUIRED":
      return "Your bank needs you to sign in again. Disconnect this bank and connect it again." + tag;
    case "INVALID_ACCESS_TOKEN":
    case "ITEM_NOT_FOUND":
    case "INVALID_PUBLIC_TOKEN":
      return "This bank connection is no longer valid. Disconnect it and connect the bank again." + tag;
    case "INVALID_API_KEYS":
    case "INVALID_CLIENT_ID":
    case "INVALID_SECRET":
      return "The bank service keys are missing or wrong. Whoever manages the hosting needs to check them." + tag;
    case "PRODUCT_NOT_READY":
      return "The bank is still preparing your transactions. Wait a minute and try again." + tag;
    case "TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION":
      return "The bank's data changed while syncing. Try again." + tag;
    case "RATE_LIMIT_EXCEEDED":
    case "TRANSACTIONS_LIMIT":
      return "Too many requests to the bank. Wait a minute and try again." + tag;
    case "INSTITUTION_DOWN":
    case "INSTITUTION_NOT_RESPONDING":
    case "INSTITUTION_NO_LONGER_SUPPORTED":
      return "The bank isn't responding right now. Try again later." + tag;
    default:
      return "The bank service reported a problem. Try again, and if it continues, disconnect and reconnect the bank." + tag;
  }
}
