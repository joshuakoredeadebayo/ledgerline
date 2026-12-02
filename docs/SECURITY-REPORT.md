# Ledgerline security report (pre-launch review)

Date: 1 December 2026. Scope: the application code, the database migrations, the project folder you uploaded (including its
git history) and its dependencies. Not in scope: your live Supabase, Vercel, GitHub, Plaid and Intuit accounts, which I can't
see from here. Anything that can only be done there is in **"What only you can do"** below and in `PRE-LAUNCH-CHECKLIST.md`.

## 1. The short version

* The foundations were already good: row-level security on all 30 tables, no "allow everyone" rules, every form action
  checks who is calling, no script-injection points, escaped emails, a proper OAuth handshake, and **no leaked keys in all 53
  commits of your git history**.
* I found and fixed **real gaps**: no rate limit on sign-in, no way to reset a forgotten password, weak password rules, no browser
  security headers, session cookies readable by scripts, a leftover debug message that showed raw errors, and bank and
  QuickBooks access tokens that any signed-in team member could read through the database API.
* **One urgent thing is yours to do:** the `.env.local` file in the folder you uploaded to me contained your live Supabase
  **service-role key** (the key that bypasses all database protection). It was never committed to git, but it has now left your
  machine. **Rotate it before launch.** Steps are in section 4.
* Nothing here has been run against your live database or site. The database changes (0023, 0024) are written carefully but
  untested on your data: take a Supabase backup first, and follow the order in section 4.

## 2. What you asked for, one by one

| # | You asked for | Result | What I did / found |
|---|---|---|---|
| 1 | A real login, every password hashed | **Already in place** (and improved) | Login uses Supabase Auth, which stores only salted bcrypt hashes; the app never stores or logs a password (a test checks this). I raised the minimum to 10 characters, block common passwords and passwords built from the email, and enforce it on the server for sign-up, reset and change. |
| 2 | API keys on the server, never the browser | **Verified + guarded** | Only the Supabase URL and public (anon) key are sent to browsers, which is by design. The service key, bank and accounting secrets are used only in server code. New tests fail the build if a browser file ever touches a secret or the service client, or if a secret-looking variable gets a `NEXT_PUBLIC_` name. |
| 3 | Lock the database so people see only their own data | **Verified; 2 gaps closed, 1 needs your check** | All 30 tables have row-level security; none allows everyone. Closed: bank/QuickBooks tokens were readable by any member (now server-only, plus `0024`); database functions were callable without logging in (now closed, `0023`). **Needs you:** `plaid_items` and `quickbooks_items` were created by hand, so their rules aren't in the repo. Run `supabase/security_audit.sql` and send me the output. |
| 4 | HTTPS everywhere | **Done** | Vercel already redirects http to https. I added HSTS (browsers refuse http for two years) and `upgrade-insecure-requests`. |
| 5 | Check every form on the server | **Verified** | All 85 server actions check who is calling; every action that changes data also checks the person's role (a test enforces both). Inputs are validated on the server, with length and size limits. |
| 6 | Block XSS | **Verified + headers added** | No raw-HTML injection anywhere (React escapes text; a test forbids `dangerouslySetInnerHTML`/`eval`); email templates escape user text. Added anti-framing and a Content-Security-Policy (see Residual risks about enforcement). |
| 7 | Safe queries, no SQL injection | **Verified + guarded** | All queries are parameterized. The only risk is building a filter *string*; the 4 places that do so are reviewed and a test fails if a new one appears. Search text is escaped for wildcards. |
| 8 | Rate limit the login | **Done** | Sign-in: 8 tries per email and 40 per IP per 15 minutes. Sign-up, password reset and password change are limited too. Counted in the database, so it holds across servers. Needs `0023`; until then it fails open (logs only) rather than locking people out. |
| 9 | CSRF protection | **Verified** | Next.js server actions reject requests whose origin isn't this site. Session cookies are SameSite=Lax. There are no custom POST endpoints; the QuickBooks connect flow uses a secret `state` value in a secure cookie. |
| 10 | Secure session cookies | **Done** | Now `httpOnly` (scripts can't read them), `secure` in production, `SameSite=Lax`. I deleted the unused browser auth client that would have needed them readable. |
| 11 | Password reset links that expire | **Built; expiry is a dashboard setting** | There was no password reset at all. I built it (forgot-password page, one-time link, new-password page that also signs out other devices, same answer whether or not the email exists, rate limited). Link lifetime is set in Supabase (see section 4: set it to 15 minutes). |
| 12 | Limit file uploads | **Verified** | The app stores no uploaded files. The one file input (statement import) reads a CSV in the browser, caps its size, and sends at most 1,000 rows per request to the server. |
| 13 | Lock the admin pages | **Verified** | Every settings, payroll, audit-log and entity page checks the role on the server, not just in the menu; a test covers the export routes. |
| 14 | Recheck every price on the server | **Not applicable yet** | There is no checkout or pricing in the app. Money that is calculated (payroll, VAT, journal balances) is always recomputed on the server and tested. Any future crypto or card payment must be priced and confirmed on the server the same way. |
| 15 | Turn off debug mode | **Done** | Found a "TEMP: showing raw message while we debug" in sign-up that showed raw auth errors; replaced with safe messages (details go only to the server log). `X-Powered-By` removed, source maps off, no `console.log` left (a test enforces it). |
| 16 | Update risky packages, delete unused ones | **Needs you (no internet here)** | Your lockfile pins Next.js 15.5.25, but a security release (15.5.27, 30 Sept 2026) exists. Six packages are unused. Exact commands in section 4. |
| 17 | Scan git history for leaked keys | **Done: clean** | 53 commits scanned for keys, tokens, private keys and secret-looking assignments; none found. No `.env` file was ever committed (only the `.env.example` files, which hold placeholders). |
| 18 | Replace any leaked keys | **Needs you** | Nothing leaked via git, but the service-role key in the uploaded `.env.local` should be rotated (section 4). I can't rotate keys in your accounts. |
| 19 | Test every fix | **Done** | 22 new automated security checks plus 4 unit-test groups. I also broke each rule on purpose 13 times (adding an XSS sink, removing a login check, deleting a header, pasting a fake key and so on) and confirmed every one is caught. Run them any time with `npm test`. |
| 20 | "Follow me, comment Lock" | **Skipped** | That line is from a social-media post. Nothing to follow; the full checklist is in this folder. |

## 3. Findings, most serious first

1. **High: live service-role key in the shared project folder.** Fix: rotate (section 4).
2. **High: bank/QuickBooks access tokens readable by any signed-in team member** through the database API. Fixed: tokens are read only by
   server code (`lib/supabase/secrets.ts`, server-only), and `0024` makes the database refuse those columns to user sessions. Deploy the code
   first, check bank sync and QuickBooks, then run `0024`.
3. **Medium: no sign-in rate limit.** Fixed (above).
4. **Medium: no password reset and weak password rules.** Fixed (above).
5. **Medium: no browser security headers; framework version advertised.** Fixed in `next.config.ts`.
6. **Medium: session cookies readable by page scripts.** Fixed.
7. **Medium: database functions runnable by people who aren't signed in.** Fixed by `0023` (only the invitation check used by the sign-up page stays open).
8. **Medium: Next.js behind the latest security release.** Upgrade command in section 4.
9. **Low: debug message exposing raw auth errors.** Fixed.
10. **Low: bank sync action lacked an upfront role check** (it was enforced later in the chain). Added at the top.
11. **Low: six unused packages and an unused browser auth client.** Client removed; package removal command below.
12. **Info: hand-made tables not in the repo** (`plaid_items`, `quickbooks_items`): audit script provided.

## 4. What only you can do

**Do these in this order.**

1. **Back up**: Supabase, Database, Backups (or Point-in-time recovery on a paid plan).
2. **Rotate the service-role key.** Supabase, Project Settings, API keys: create/roll the secret (service-role) key; if your project uses
   the legacy JWT keys, rolling the JWT secret changes both the anon and service keys. Put the new values into Vercel
   (Settings, Environment Variables: `SUPABASE_SERVICE_ROLE_KEY`, and `NEXT_PUBLIC_SUPABASE_ANON_KEY` if it changed), tick **Sensitive**
   on the secret ones, redeploy. Also rotate anything you know was ever shared: `CRON_SECRET`, Resend, Plaid and Intuit secrets are
   not in the uploaded file, so they are only at risk if you shared them elsewhere.
3. **Run `0023_security_hardening.sql`**, then re-run `0017_schema_health.sql`.
4. **Install `ledgerline-security.zip`** (drag over the project, Replace) and **delete the file `lib\supabase\client.ts`** by hand
   (a zip can't delete files). Push and wait for the deploy.
5. **Check bank sync and QuickBooks still work** (Settings, Integrations: sync a bank, read from QuickBooks). Only then run
   **`0024_lock_token_columns.sql`**, and check them again. If anything breaks, tell me; the code path is server-only so it should not.
6. **Run `supabase/security_audit.sql`** in the SQL editor (it changes nothing) and send me the results. I specifically need blocks 1, 4 and 5.
7. **Supabase dashboard, Authentication:**
   * Email OTP expiration (the password-reset link lifetime): set to **900** seconds (15 minutes).
   * URL Configuration: set the **Site URL** to your live address and add `https://ledgerline-bay.vercel.app/auth/callback` (and your own domain's) to **Redirect URLs**. Remove any you don't use.
   * Providers, Email: keep **Confirm email** on. Set **minimum password length 10**. Turn on **leaked password protection** if your plan allows.
   * Rate Limits: leave the defaults on, or tighten them.
   * Add two-factor sign-in for yourself on Supabase, Vercel and GitHub accounts.
8. **Update packages** (on your computer, in the project folder, Command Prompt):
   ```
   npm install next@15.5.27
   npm uninstall @hookform/resolvers @tanstack/react-query date-fns react-hook-form sonner zustand
   npm audit
   npm run build
   ```
   (Use a newer 15.5.x if one exists; check with `npm view next@15.5 version`.) Send me the `npm audit` output if it lists anything high or critical. Commit `package.json` **and** `package-lock.json` together.
9. **GitHub:** Settings, Code security: turn on **Secret scanning** and **Push protection**, **Dependabot alerts**; protect the `main` branch.
10. **Content-Security-Policy:** open the live site with the browser console open (F12), use the app, connect a bank and QuickBooks, and look for
    "Content Security Policy" messages. If none appear, edit `next.config.ts`: rename the header `Content-Security-Policy-Report-Only` to `Content-Security-Policy`. If some appear, send them to me.

## 5. Residual risks (honest list)

* The strict script policy is **report-only** until you confirm nothing legitimate is blocked (step 10).
* Many forms return the database's own error text to the page when something unexpected fails. It rarely reveals anything sensitive, but a
  later clean-up should map these to friendly messages.
* No in-app two-factor sign-in, and no alert on repeated failed logins yet.
* Hand-made tables could have different protection from what is documented; step 6 resolves that.
* This was a code review and automated testing, not a penetration test. Before real customer data goes in, consider an independent test.
  Nigerian data-protection duties (NDPA) also apply once you hold customers' staff and financial data.

## 6. Re-running the checks

`npm test` runs all 39 behaviour tests and all 22 security checks. If a security check fails, read its message; it names the file and the rule.
