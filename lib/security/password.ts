/**
 * The password rules. Checked on the server (the page can show hints, but only the server decides), for sign-up,
 * choosing a new password and resetting one. Supabase stores only a salted bcrypt hash of whatever passes; the app
 * never stores or logs a password.
 *
 * The aim is length and unpredictability rather than fussy symbol rules: at least 10 characters, nothing from the
 * lists of passwords attackers try first, and nothing built from the person's own email.
 */

export const MIN_PASSWORD_LENGTH = 10;
export const MAX_PASSWORD_LENGTH = 128;

// The passwords attackers try first (and obvious variations on this product's name). Matched after lower-casing and
// removing trailing digits and symbols, so "Password123!" is caught as well as "password".
const COMMON = new Set(
  (
    "password passw0rd p@ssword p@ssw0rd pass word123 letmein welcome admin administrator qwerty qwertyuiop qwerty123 azerty " +
    "asdfgh asdfghjkl zxcvbn zxcvbnm abc123 abcdef abcdefgh iloveyou monkey dragon master shadow sunshine princess football " +
    "baseball superman batman trustno1 starwars login changeme default secret test testing guest user root ledger ledgerline " +
    "ledgerline1 nigeria lagos naira finance accounting money company business payroll sysfinance 1q2w3e 1qaz2wsx qazwsx " +
    "iloveu whatever freedom hello hello123 welcome1 welcome123 summer winter spring autumn michael jessica jennifer"
  ).split(" ")
);

const normalise = (s: string) => s.toLowerCase().replace(/[^a-z0-9@]+$/g, "").replace(/\d+$/g, "");

/** Returns a plain-language problem with the password, or null when it is acceptable. */
export function checkPassword(password: string, context: { email?: string } = {}): string | null {
  if (typeof password !== "string") return "Enter a password.";
  if (password.length < MIN_PASSWORD_LENGTH) return `Use at least ${MIN_PASSWORD_LENGTH} characters.`;
  if (password.length > MAX_PASSWORD_LENGTH) return `Use at most ${MAX_PASSWORD_LENGTH} characters.`;
  if (/^(.)\1+$/.test(password)) return "That password is too easy to guess. Mix different characters.";
  if (/^\d+$/.test(password)) return "Use more than just numbers.";
  const lower = password.toLowerCase();
  if (COMMON.has(lower) || COMMON.has(normalise(password))) return "That password is too common. Choose something harder to guess.";
  // A common word with a few characters added ("passwordxx", "iloveyou99!!") is just as guessable.
  for (const word of COMMON) {
    if (word.length >= 6 && lower.startsWith(word) && lower.length - word.length <= 4) return "That password is too common. Choose something harder to guess.";
  }
  if (/^(0123456789|1234567890|12345678901|qwertyuiop|asdfghjkl|abcdefghij)/.test(lower)) return "That password is too easy to guess. Choose something less predictable.";
  const local = (context.email ?? "").split("@")[0]?.toLowerCase() ?? "";
  if (local.length >= 4 && lower.includes(local)) return "Don't use your email address in your password.";
  return null;
}
