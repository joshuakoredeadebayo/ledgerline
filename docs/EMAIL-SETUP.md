# Setting up email (about 30 minutes, once)

Ledgerline sends two kinds of email:

1. **Its own emails**: team invitations, a welcome message when someone joins, role-change and removal notices, and notification emails (assignments, reviews, @mentions, reminders, recurring entries). These go through **Resend**.
2. **Sign-in emails**: "confirm your email" when someone signs up, and "reset your password". These are sent by **Supabase**, which needs its own setup (Part 4). Without it, only people on your own Supabase team can receive them.

Until Parts 1 to 3 are done, Ledgerline still works: an invitation shows a link you copy and send yourself, and notifications appear in the app. Every email Ledgerline tries to send is saved and sent as soon as email is working, so nothing is lost.

---

## Part 1: Resend account and your sending domain

1. Go to **resend.com**, create an account, and sign in.
2. Open **Domains**, then **Add Domain**. Enter a domain you own, such as `ledgerline.com` (or a subdomain like `mail.yourcompany.com`).
3. Resend shows a few **DNS records** (SPF and DKIM; sometimes DMARC). Add each one where your domain is managed (your registrar or DNS host, such as GoDaddy, Namecheap or Cloudflare): *type, name and value exactly as shown*.
4. Back in Resend, click **Verify**. This can take a few minutes up to a few hours. Wait for the green **Verified**.

> Why this matters: until a domain is verified, Resend only delivers to **the email address of your own Resend account**. Your team would receive nothing.

## Part 2: Tell Ledgerline (Vercel)

1. In Resend, open **API Keys**, then **Create API Key**. Choose **Sending access**. Copy it (you only see it once).
2. In **Vercel**, open your project, then **Settings**, then **Environment Variables**, and add (Production):

| Name | Value |
|---|---|
| `RESEND_API_KEY` | the key you just copied (turn on **Sensitive**) |
| `EMAIL_FROM` | `Ledgerline <notifications@yourdomain.com>` (an address on the domain you verified) |
| `EMAIL_REPLY_TO` | optional: where replies should go, such as `support@yourdomain.com` |
| `NEXT_PUBLIC_APP_URL` | your live address, such as `https://app.yourdomain.com` (so links in emails point to the right place) |

3. **Redeploy** (Deployments, the three dots, Redeploy).

## Part 3: Delivery tracking (recommended, 5 minutes)

This lets Ledgerline show whether an invitation was **delivered** or **bounced** (for example, a mistyped address).

1. In Resend, open **Webhooks**, then **Add Webhook**.
2. Endpoint URL: `https://YOUR-APP-ADDRESS/api/webhooks/resend`
3. Tick the events: **email.delivered**, **email.bounced**, **email.complained**.
4. Copy the **Signing secret** (it starts with `whsec_`).
5. In Vercel, add `RESEND_WEBHOOK_SECRET` with that value (Sensitive), then redeploy.

## Part 4: Sign-up and password-reset emails (Supabase)

Supabase's built-in email sender is only for trying things out: it can only email people on your own Supabase team, and it is heavily rate-limited. For real users, point Supabase at Resend:

1. In **Supabase**, open your project, then **Authentication**, then **Emails** (or **Project Settings**, **Authentication**, **SMTP Settings**).
2. Turn on **Custom SMTP** and fill in:
   * **Sender email:** `notifications@yourdomain.com` (same domain as above)
   * **Sender name:** `Ledgerline`
   * **Host:** `smtp.resend.com`
   * **Port:** `465`
   * **Username:** `resend`
   * **Password:** your Resend API key
3. Save.
4. While you're there (Authentication, Email Templates), you can reword the "Confirm signup" and "Reset password" messages.
5. Authentication, Rate Limits: raise the **emails per hour** limit if you expect many sign-ups at once.

## Part 5: Test it

1. In Ledgerline, open **Settings, then Organization**, find the **Email** card, and click **Send a test email to me**. It should arrive within a minute (check spam the first time).
2. Open **Settings, Members** and invite a colleague (or a second address of yours). Under "Pending invitations" you'll see **Email sent**, then **Email delivered** if you set up Part 3.
3. Sign out and try **Forgot your password?** on the sign-in page.

## Who gets which email

| Email | Sent when | Can the person switch it off? |
|---|---|---|
| Invitation | You invite someone | no |
| Welcome | They create their account | no |
| Role changed / removed | You change or remove them | no (their access changed) |
| Assigned to you, review requested, @mention | something is assigned or mentioned | yes: **My account, Email notifications** |
| Reminders (overdue invoices, bills, budgets, VAT) | the daily job | yes |
| System messages (recurring entries ready) | the daily job | yes |
| Confirm email, reset password | sign-up and reset | no (sent by Supabase) |

## If something goes wrong

The **Email** card in Settings, Organization, lists recent problems with the reason, and has a **Retry failed emails** button. Failed emails are also retried automatically (after 5 minutes, 30 minutes, 2 hours, 6 hours and 24 hours).

| You see | What it means | Fix |
|---|---|---|
| "Email isn't set up" | `RESEND_API_KEY` is missing | Part 2, then redeploy |
| "Test mode… only the Resend account owner" | `EMAIL_FROM` isn't set, or isn't on a verified domain | Parts 1 and 2 |
| "The sending domain isn't verified" | DNS records not found yet | Check Part 1 step 3, wait, then **Retry failed emails** |
| "The email service rejected the API key" | wrong or deleted key | create a new key, update Vercel, redeploy |
| "That email address isn't valid" / bounced | typo, or the mailbox doesn't exist | correct the address and invite again |
| Arrives in spam | new domain with no reputation | ask people to mark it "not spam"; keep DMARC set; volume builds trust |

Free plans have daily and monthly sending limits (check Resend's current limits). If you outgrow them, upgrade the Resend plan; nothing in Ledgerline changes.
