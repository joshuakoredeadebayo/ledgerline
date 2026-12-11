const escapeHtml = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** The invitation email: a plain, single-button message that renders everywhere. */
export function invitationEmail(input: {
  organizationName: string;
  inviterEmail: string;
  roleLabel: string;
  link: string;
  expiresOn: string;
}) {
  const org = escapeHtml(input.organizationName);
  const inviter = escapeHtml(input.inviterEmail);
  const role = escapeHtml(input.roleLabel);
  const link = escapeHtml(input.link);
  const expires = escapeHtml(input.expiresOn);

  const subject = `${input.inviterEmail} invited you to ${input.organizationName} on Ledgerline`;

  const html = `<!doctype html>
<html>
  <body style="margin:0;padding:0;background:#f7f7fd;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#000000;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f7f7fd;padding:32px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:480px;background:#ffffff;border:1px solid #ececf6;border-radius:12px;padding:32px;">
            <tr>
              <td>
                <p style="margin:0 0 20px;font-size:15px;font-weight:600;color:#100ded;">Ledgerline</p>
                <h1 style="margin:0 0 12px;font-size:20px;line-height:28px;font-weight:600;color:#000000;">You&rsquo;re invited to join ${org}</h1>
                <p style="margin:0 0 20px;font-size:14px;line-height:22px;color:#46465f;">
                  ${inviter} has invited you to ${org} on Ledgerline as <strong style="color:#000000;">${role}</strong>.
                  Choose a password to create your account and get started.
                </p>
                <p style="margin:0 0 24px;">
                  <a href="${link}" style="display:inline-block;background:#100ded;color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;padding:12px 22px;border-radius:8px;">Accept invitation</a>
                </p>
                <p style="margin:0 0 6px;font-size:12px;line-height:18px;color:#62627f;">If the button doesn&rsquo;t work, paste this link into your browser:</p>
                <p style="margin:0 0 20px;font-size:12px;line-height:18px;word-break:break-all;"><a href="${link}" style="color:#100ded;">${link}</a></p>
                <p style="margin:0;font-size:12px;line-height:18px;color:#62627f;">
                  This invitation works once and expires on ${expires}. If you weren&rsquo;t expecting it, you can ignore this email.
                </p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  const text = [
    `You're invited to join ${input.organizationName} on Ledgerline`,
    "",
    `${input.inviterEmail} has invited you as ${input.roleLabel}.`,
    "Choose a password to create your account:",
    input.link,
    "",
    `This invitation works once and expires on ${input.expiresOn}. If you weren't expecting it, you can ignore this email.`,
  ].join("\n");

  return { subject, html, text };
}

/** A short notification email: a headline, a line of detail and one button back into the app. */
export function notificationEmail(input: { title: string; body?: string | null; link: string; organizationName: string }) {
  const title = escapeHtml(input.title);
  const body = input.body ? escapeHtml(input.body) : "";
  const org = escapeHtml(input.organizationName);
  const link = escapeHtml(input.link);

  const subject = `${input.title} · ${input.organizationName}`;
  const html = `<!doctype html>
<html>
  <body style="margin:0;padding:0;background:#f7f7fd;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#000000;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f7f7fd;padding:32px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:480px;background:#ffffff;border:1px solid #ececf6;border-radius:12px;padding:28px;">
            <tr>
              <td>
                <p style="margin:0 0 16px;font-size:15px;font-weight:600;color:#100ded;">Ledgerline</p>
                <h1 style="margin:0 0 10px;font-size:18px;line-height:26px;font-weight:600;color:#000000;">${title}</h1>
                ${body ? `<p style="margin:0 0 20px;font-size:14px;line-height:22px;color:#46465f;">${body}</p>` : ""}
                <p style="margin:0 0 20px;"><a href="${link}" style="display:inline-block;background:#100ded;color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;padding:11px 20px;border-radius:8px;">Open in Ledgerline</a></p>
                <p style="margin:0;font-size:12px;line-height:18px;color:#62627f;">You&rsquo;re receiving this because of your role in ${org}. You can turn these emails off under My account.</p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
  const text = [input.title, input.body ?? "", "", `Open in Ledgerline: ${input.link}`].filter((l, i) => l !== "" || i === 2).join("\n");
  return { subject, html, text };
}

// ────────────────────────────────────────────────────────────────
// Member and system emails: one shared layout so they all look alike
// ────────────────────────────────────────────────────────────────

function shell(opts: { heading: string; paragraphs: string[]; button?: { label: string; link: string }; footer: string }) {
  const heading = escapeHtml(opts.heading);
  const paragraphs = opts.paragraphs.map((p) => `<p style="margin:0 0 16px;font-size:14px;line-height:22px;color:#46465f;">${escapeHtml(p)}</p>`).join("\n                ");
  const button = opts.button
    ? `<p style="margin:8px 0 20px;"><a href="${escapeHtml(opts.button.link)}" style="display:inline-block;background:#100ded;color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;padding:12px 22px;border-radius:8px;">${escapeHtml(opts.button.label)}</a></p>
                <p style="margin:0 0 20px;font-size:12px;line-height:18px;word-break:break-all;color:#62627f;">${escapeHtml(opts.button.link)}</p>`
    : "";
  const html = `<!doctype html>
<html>
  <body style="margin:0;padding:0;background:#f7f7fd;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#000000;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f7f7fd;padding:32px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:480px;background:#ffffff;border:1px solid #ececf6;border-radius:12px;padding:32px;">
            <tr>
              <td>
                <p style="margin:0 0 20px;font-size:15px;font-weight:600;color:#100ded;">Ledgerline</p>
                <h1 style="margin:0 0 14px;font-size:20px;line-height:28px;font-weight:600;color:#000000;">${heading}</h1>
                ${paragraphs}
                ${button}
                <p style="margin:0;font-size:12px;line-height:18px;color:#62627f;">${escapeHtml(opts.footer)}</p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
  const text = [opts.heading, "", ...opts.paragraphs, ...(opts.button ? ["", `${opts.button.label}: ${opts.button.link}`] : []), "", opts.footer].join("\n");
  return { html, text };
}

/** Sent when someone accepts an invitation and creates their account. */
export function welcomeEmail(input: { organizationName: string; roleLabel: string; link: string }) {
  const { html, text } = shell({
    heading: `Welcome to ${input.organizationName}`,
    paragraphs: [`Your Ledgerline account is ready. You've joined ${input.organizationName} as ${input.roleLabel}.`, "If you're asked to confirm your email address, look for that message in your inbox first, then sign in."],
    button: { label: "Open Ledgerline", link: input.link },
    footer: "If you didn't expect this, you can ignore this email.",
  });
  return { subject: `Welcome to ${input.organizationName} on Ledgerline`, html, text };
}

/** Sent to a person whose role in an organization was changed. */
export function memberRoleChangedEmail(input: { organizationName: string; roleLabel: string; changedBy: string; link: string }) {
  const { html, text } = shell({
    heading: `Your role in ${input.organizationName} changed`,
    paragraphs: [`${input.changedBy} changed your role in ${input.organizationName}. You are now ${input.roleLabel}.`, "What you can see and do in Ledgerline follows your role."],
    button: { label: "Open Ledgerline", link: input.link },
    footer: "If this is unexpected, contact the person who manages your organization.",
  });
  return { subject: `Your role in ${input.organizationName} is now ${input.roleLabel}`, html, text };
}

/** Sent to a person who has been removed from an organization (they can no longer sign in to it, so no button). */
export function memberRemovedEmail(input: { organizationName: string; removedBy: string }) {
  const { html, text } = shell({
    heading: `You no longer have access to ${input.organizationName}`,
    paragraphs: [`${input.removedBy} removed you from ${input.organizationName} on Ledgerline.`, "Your sign-in still exists, but it no longer opens that organization's books."],
    footer: "If you think this is a mistake, contact the person who manages the organization.",
  });
  return { subject: `You've been removed from ${input.organizationName} on Ledgerline`, html, text };
}

/** The test message sent from Settings so you can confirm email works. */
export function testEmail(input: { organizationName: string; sandbox: boolean; link: string }) {
  const { html, text } = shell({
    heading: "Email is working",
    paragraphs: [
      `This is a test message from Ledgerline for ${input.organizationName}. If you can read it, invitations and notifications can reach people.`,
      input.sandbox ? "Note: email is still in test mode, so it only reaches the Resend account owner. To email your team, verify your own domain in Resend and set EMAIL_FROM." : "Your sending domain is set up.",
    ],
    button: { label: "Open Ledgerline", link: input.link },
    footer: "This was sent because someone pressed “Send a test email” in Settings.",
  });
  return { subject: "Ledgerline test email", html, text };
}
