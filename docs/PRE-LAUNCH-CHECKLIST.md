# Pre-launch checklist

Tick each box. Items marked (you) can only be done in your own accounts; the rest are already in the code and enforced by `npm test`.

## Secrets
- [ ] (you) Rotate the Supabase service-role key; update Vercel; redeploy
- [ ] (you) Vercel: mark secret variables **Sensitive**; keep separate values for Production and Preview
- [ ] (you) Never put a real `.env` file in a zip or a chat again. Share `.env.example` only
- [x] Git history scanned: no leaked keys (53 commits)
- [x] `.env.local` ignored by git; example files hold placeholders only
- [x] Server-only guards on the service client, token helper and rate limiter
- [ ] (you) Turn on GitHub secret scanning and push protection

## Sign-in and sessions
- [x] Passwords hashed by Supabase Auth; server-side rules (10+ characters, no common passwords)
- [x] Sign-in, sign-up, reset and password change rate limited (needs 0023)
- [x] Password reset flow built; one-time link; other devices signed out afterwards
- [ ] (you) Supabase: Email OTP expiration 900s; Confirm email on; min password length 10; redirect URLs set
- [x] Session cookies httpOnly, Secure, SameSite=Lax
- [ ] (you) Two-factor sign-in on Supabase, Vercel, GitHub, Resend, Plaid and Intuit accounts

## Data
- [x] Row-level security on all tables from the migrations, no open policies
- [ ] (you) Run `supabase/security_audit.sql` and review (hand-made tables)
- [x] Bank/QuickBooks tokens read only on the server
- [ ] (you) Run 0023, deploy, test syncs, then run 0024
- [ ] (you) Backups on; try a test restore once

## Web security
- [x] HTTPS only (Vercel redirect + HSTS); framework header hidden; source maps off
- [x] Anti-framing, nosniff, referrer and permissions headers
- [ ] (you) Check the console for Content-Security-Policy reports, then enforce the strict policy
- [x] No XSS sinks; emails escaped; server actions origin-checked (CSRF)
- [x] Parameterized queries; raw filter strings reviewed and guarded by a test

## Forms and money
- [x] Every server action checks identity; every data-changing action checks role
- [x] Admin pages and export routes check the role on the server
- [x] Payroll, VAT and journal amounts recomputed on the server
- [ ] Before any payment feature (crypto or card): price, amount and confirmation decided on the server only; verify webhook signatures; idempotency keys

## Uploads
- [x] No stored uploads; the CSV import has a size limit and a per-request row cap

## Packages
- [ ] (you) `npm install next@15.5.27` (or newer 15.5.x), remove the six unused packages, `npm audit`, rebuild
- [ ] (you) Turn on Dependabot alerts

## Operations
- [ ] Decide who is told, and how, if something goes wrong; keep the Supabase and Vercel support contacts handy
- [ ] Review logs weekly for repeated failed logins and rate-limit hits
- [ ] Consider an independent penetration test before onboarding real customers
