/*
 * Ledgerline security checks. Run with:  npm test   (or:  node scripts/tests/security.js)
 *
 * These read the project's own files and fail if a security rule is broken, so a later change can't quietly undo a
 * protection: a secret in browser code, a form action that skips the "who is this?" check, a table with no row-level
 * security, a missing browser security header, and so on.
 *
 * When one fails, read its message, fix the code, and only add an exception to an allow-list here if you have checked
 * that the exception is safe.
 */
const fs = require("fs");
const path = require("path");
const assert = require("assert");
const { execSync } = require("child_process");

const root = path.resolve(__dirname, "../..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const exists = (f) => fs.existsSync(path.join(root, f));

function walk(dir, exts, out = []) {
  const abs = path.join(root, dir);
  if (!fs.existsSync(abs)) return out;
  for (const name of fs.readdirSync(abs)) {
    if (name === "node_modules" || name === ".next" || name === ".git") continue;
    const rel = path.join(dir, name);
    const st = fs.statSync(path.join(root, rel));
    if (st.isDirectory()) walk(rel, exts, out);
    else if (exts.some((e) => name.endsWith(e))) out.push(rel.split(path.sep).join("/"));
  }
  return out;
}
const SRC = [...walk("app", [".ts", ".tsx"]), ...walk("components", [".ts", ".tsx"]), ...walk("lib", [".ts", ".tsx"]), "middleware.ts"].filter(exists);
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/[^\n]*/g, "$1");

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

// ── Project hygiene ────────────────────────────────────────────────────────────
test("hygiene: no leftover duplicate folders (old copies of the code that can break the build)", () => {
  const leftovers = ["lib/lib", "lib/app", "lib/components", "app/(app)/reconciliation/exception", "app/(app)/reconciliation/pending matches"].filter((d) => exists(d));
  assert.deepStrictEqual(leftovers, [], "delete these folders: they are stray copies and are not used by the app: " + leftovers.join(", "));
});

// ── Secrets and the browser ────────────────────────────────────────────────────
const SERVER_ONLY_MARKERS = ["createAdminClient", "lib/supabase/secrets", "lib/security/rate-limit\"", "SUPABASE_SERVICE_ROLE_KEY", "CRON_SECRET", "PLAID_SECRET", "QUICKBOOKS_CLIENT_SECRET", "RESEND_API_KEY"];

test("secrets: no file that runs in the browser touches a server secret or the service client", () => {
  const offenders = [];
  for (const f of SRC) {
    const s = read(f);
    if (!/^\s*["']use client["']/.test(s)) continue;
    for (const m of SERVER_ONLY_MARKERS) if (s.includes(m)) offenders.push(`${f} mentions ${m}`);
  }
  assert.deepStrictEqual(offenders, []);
});
test("secrets: nothing secret is exposed to the browser through a NEXT_PUBLIC_ variable", () => {
  const bad = [];
  for (const f of SRC) {
    for (const m of read(f).matchAll(/NEXT_PUBLIC_[A-Z0-9_]+/g)) {
      if (/(SECRET|SERVICE|PRIVATE|PASSWORD|TOKEN)/.test(m[0]) || (/KEY/.test(m[0]) && !/ANON_KEY|PUBLISHABLE/.test(m[0]))) bad.push(`${f}: ${m[0]}`);
    }
  }
  assert.deepStrictEqual(bad, []);
});
test("secrets: the service client and token helper are server-only", () => {
  for (const f of ["lib/supabase/admin.ts", "lib/supabase/secrets.ts", "lib/security/rate-limit.ts"]) assert.ok(/import "server-only"/.test(read(f)), `${f} must start with import "server-only"`);
});
test("secrets: no key, token or private key is written into the source code", () => {
  const patterns = [/eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{15,}/, /\b(sk|rk)_(live|test)_[A-Za-z0-9]{16,}/, /\bre_[A-Za-z0-9]{20,}/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/, /\bAKIA[0-9A-Z]{16}\b/];
  const hits = [];
  for (const f of [...SRC, ...walk("scripts", [".js"]), ...walk("supabase", [".sql"])]) {
    const s = read(f);
    for (const p of patterns) if (p.test(s)) hits.push(`${f} matches ${p}`);
  }
  assert.deepStrictEqual(hits, []);
});
test("secrets: real environment files are not tracked by git and the example file holds placeholders only", () => {
  const gitignore = exists(".gitignore") ? read(".gitignore") : "";
  assert.ok(/\.env\.local|\.env\*/.test(gitignore), ".gitignore must list .env.local");
  try {
    const tracked = execSync("git ls-files", { cwd: root, encoding: "utf8" }).split("\n").filter((f) => /(^|\/)\.env(\.|$)/.test(f) && !/\.example$/.test(f));
    assert.deepStrictEqual(tracked, [], "an environment file is tracked by git");
  } catch (e) {
    if (e instanceof assert.AssertionError) throw e; // no git here: skip
  }
  for (const f of [".env.example", "lib/.env.example", "supabase/.env.example"].filter(exists)) {
    for (const line of read(f).split("\n")) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/);
      if (m && /^eyJ[\w-]{10,}\./.test(m[2].trim())) assert.fail(`${f}: ${m[1]} looks like a real key`);
    }
  }
});

// ── Who is calling? ────────────────────────────────────────────────────────────
const ACTIONS_WITHOUT_LOGIN = new Set(["login", "signup", "logout", "requestPasswordReset"]);
test("forms: every server action checks who is calling before doing anything", () => {
  const offenders = [];
  for (const f of walk("lib/actions", [".ts"])) {
    const s = read(f);
    if (!/^\s*["']use server["']/.test(s)) continue;
    for (const part of s.split(/\nexport async function /).slice(1)) {
      const name = part.split("(")[0];
      if (ACTIONS_WITHOUT_LOGIN.has(name)) continue;
      if (!/getCurrentMembership\(|auth\.getUser\(|requireMembership\(/.test(part)) offenders.push(`${f}::${name}`);
    }
  }
  assert.deepStrictEqual(offenders, []);
});
test("forms: actions that change data also check the caller's role", () => {
  // Read-only helpers and "my own settings" actions are scoped to the signed-in user instead of a role.
  const OWN_DATA = new Set(["changePassword", "updatePassword", "getUnreadCount", "listNotifications", "markNotificationRead", "markAllNotificationsRead", "saveNotificationPreferences", "listComments", "deleteComment", "withdrawReview", "getLinkableAccounts", "listQuickBooksConnections", "listOrganizationMembers"]);
  const offenders = [];
  for (const f of walk("lib/actions", [".ts"])) {
    const s = read(f);
    if (!/^\s*["']use server["']/.test(s)) continue;
    for (const part of s.split(/\nexport async function /).slice(1)) {
      const name = part.split("(")[0];
      if (ACTIONS_WITHOUT_LOGIN.has(name) || OWN_DATA.has(name)) continue;
      if (!/assertPermission\(|\.role\b|role ===|role !==|isOwner|can\(/.test(part)) offenders.push(`${f}::${name}`);
    }
  }
  assert.deepStrictEqual(offenders, [], "these actions have no role check; add one, or add the name to OWN_DATA if it only touches the caller's own data");
});
const ROUTES_CHECKED_ELSEWHERE = {
  "app/api/cron/daily/route.ts": /CRON_SECRET/,
  "app/api/webhooks/quickbooks/callback/route.ts": /state/,
  "app/api/webhooks/resend/route.ts": /verifySvixSignature/,
};
test("API routes: every route checks who is calling (or checks its own secret)", () => {
  const offenders = [];
  for (const f of walk("app/api", [".ts"]).filter((x) => x.endsWith("route.ts"))) {
    const s = read(f);
    const special = ROUTES_CHECKED_ELSEWHERE[f];
    if (special) {
      if (!special.test(s)) offenders.push(`${f} (expected ${special})`);
    } else if (!/getCurrentMembership\(|auth\.getUser\(/.test(s)) offenders.push(f);
  }
  assert.deepStrictEqual(offenders, []);
});
test("API routes: the scheduled-job route compares its secret in constant time and refuses to run without one", () => {
  const s = read("app/api/cron/daily/route.ts");
  assert.ok(/timingSafeEqual/.test(s));
  assert.ok(/503/.test(s));
});
test("sessions: the middleware replaces any user headers a visitor sends, and session cookies are hardened", () => {
  const mw = read("middleware.ts");
  assert.ok(/requestHeaders\.set\("x-user-id"/.test(mw) && /requestHeaders\.set\("x-user-email"/.test(mw));
  // The function must be CALLED where cookies are written, not merely imported.
  assert.ok((mw.match(/hardenCookieOptions\(/g) ?? []).length >= 3, "middleware must harden every cookie it sets");
  assert.ok(/hardenCookieOptions\(/.test(read("lib/supabase/server.ts")), "the server client must harden the cookies it sets");
  assert.ok(!exists("lib/supabase/client.ts"), "the unused browser auth client should stay deleted, so the session cookie can stay httpOnly");
});

// ── Injection and scripts ──────────────────────────────────────────────────────
test("XSS: no raw HTML injection or dynamic code execution anywhere", () => {
  const bad = [];
  for (const f of SRC) {
    const s = stripComments(read(f));
    if (/dangerouslySetInnerHTML|\binnerHTML\s*=|\beval\s*\(|new Function\s*\(|document\.write\s*\(/.test(s)) bad.push(f);
  }
  assert.deepStrictEqual(bad, []);
});
test("XSS: text put into emails is escaped", () => {
  const s = read("lib/email-templates.ts");
  assert.ok(/escape/i.test(s), "the email templates must escape user-supplied text");
});
test("SQL injection: raw filter strings only ever contain values the server computed or a fixed list", () => {
  // The query builder sends values as parameters. The only risk is building a filter *string* with .or(`...${x}...`);
  // each place that does is listed here, with why it is safe. A new one fails this test until someone reviews it.
  const SAFE = [
    { file: "app/(app)/payroll/employees/page.tsx", vars: ["today"], why: "today is computed on the server from the clock" },
    { file: "lib/actions/payroll.ts", vars: ["monthStart"], why: "month is validated against YYYY-MM first" },
    { file: "lib/quickbooks/documents.ts", vars: ["staleBefore"], why: "an ISO date computed on the server" },
    { file: "lib/audit-log.ts", vars: ["p"], why: "p comes from a fixed list of audit categories" },
    { file: "lib/email-outbox.ts", vars: ["now", "stale"], why: "ISO timestamps computed on the server from the clock" },
  ];
  const found = [];
  for (const f of SRC) {
    for (const m of read(f).matchAll(/\.or\(\s*[^\n]*\$\{([^}]+)\}[^\n]*/g)) found.push({ file: f, expr: m[1].trim() });
  }
  const unreviewed = found.filter((x) => !SAFE.some((s) => s.file === x.file && s.vars.includes(x.expr)));
  assert.deepStrictEqual(unreviewed, [], "a raw .or()/.filter() string now includes a variable; make sure it can never hold user input, then list it in SAFE");
});
test("SQL injection: search text is escaped before it is used in a LIKE pattern", () => {
  const pages = SRC.filter((f) => /\.ilike\(/.test(read(f)));
  for (const f of pages) assert.ok(/likePattern|likeEscape/.test(read(f)) || /ilike\([^)]*"%\$\{/.test(read(f)) === false, `${f} uses ilike with unescaped input`);
});
test("SQL: the database functions that run with full rights fix their search path, and nobody anonymous can run the rest", () => {
  const sql = walk("supabase/migrations", [".sql"]).map(read).join("\n").replace(/--[^\n]*/g, "");
  const defs = [...sql.matchAll(/create (?:or replace )?function (?:public\.)?(\w+)\(([\s\S]*?)\)([\s\S]*?)\$\$/gi)];
  const loose = defs.filter(([, , , head]) => /security\s+definer/i.test(head) && !/set search_path/i.test(head)).map((d) => d[1]);
  assert.deepStrictEqual(loose, []);
  const anon = [...sql.matchAll(/grant\s+execute\s+on\s+function\s+([\w.]+)[^;]*\sto\s+[^;]*\banon\b/gi)].map((m) => m[1]).filter((n) => !/lookup_invitation/.test(n));
  assert.deepStrictEqual(anon, []);
});
test("SQL: every table the migrations create has row-level security turned on, and none allows everyone", () => {
  const sql = walk("supabase/migrations", [".sql"]).map(read).join("\n").replace(/--[^\n]*/g, "");
  const tables = [...new Set([...sql.matchAll(/create table (?:if not exists )?(?:public\.)?(\w+)/gi)].map((m) => m[1]))];
  const rls = new Set([...sql.matchAll(/alter table (?:public\.)?(\w+)\s+enable row level security/gi)].map((m) => m[1]));
  assert.deepStrictEqual(tables.filter((t) => !rls.has(t)), []);
  assert.ok(!/using\s*\(\s*true\s*\)/i.test(sql) && !/with check\s*\(\s*true\s*\)/i.test(sql), "a policy lets everyone in");
});
test("secrets in the database: the bank and QuickBooks tokens are read only through the server-only helper", () => {
  const ALLOWED = new Set(["lib/supabase/secrets.ts", "lib/quickbooks/documents.ts", "lib/quickbooks/client.ts", "app/api/webhooks/quickbooks/callback/route.ts", "lib/actions/plaid.ts"]);
  const bad = [];
  for (const f of SRC) {
    if (ALLOWED.has(f)) continue;
    if (/\.select\(\s*["'`][^"'`]*(access_token|refresh_token)/.test(read(f))) bad.push(f);
  }
  assert.deepStrictEqual(bad, []);
  // plaid.ts may only *write* the token when a bank is first connected, and may not select it through the user's session
  assert.ok(!/\.select\(\s*["'`][^"'`]*access_token/.test(read("lib/actions/plaid.ts")));
});
test("secrets in the database: tokens are WRITTEN only by the server-only helper (an upsert needs read permission on the columns it updates)", () => {
  const ALLOWED = new Set(["lib/supabase/secrets.ts", "lib/quickbooks/client.ts", "lib/quickbooks/documents.ts"]);
  const bad = [];
  for (const f of SRC) {
    if (ALLOWED.has(f)) continue;
    const s = read(f);
    for (const m of s.matchAll(/\.from\(\s*["'](?:plaid_items|quickbooks_items)["']\s*\)/g)) {
      const next = s.slice(m.index, m.index + 700);
      if (/\.(insert|upsert)\(/.test(next) && /(access_token|refresh_token)/.test(next)) bad.push(f);
    }
  }
  assert.deepStrictEqual([...new Set(bad)], [], "a token is being saved through the user's own session; use saveQuickBooksConnection / saveBankConnection");
});

// ── Transport, headers, debug ──────────────────────────────────────────────────
test("headers: the app sends HTTPS-only, anti-framing, no-sniffing and referrer protections, and hides its framework", () => {
  const sucrase = require(path.join(root, "node_modules/sucrase"));
  const code = sucrase.transform(read("next.config.ts"), { transforms: ["typescript", "imports"] }).code;
  const mod = { exports: {} };
  new Function("module", "exports", "require", "process", code)(mod, mod.exports, require, process);
  const config = mod.exports.default;
  assert.strictEqual(config.poweredByHeader, false);
  assert.strictEqual(config.productionBrowserSourceMaps, false);
  return config.headers().then((rules) => {
    const h = Object.fromEntries(rules[0].headers.map((x) => [x.key, x.value]));
    assert.match(h["Strict-Transport-Security"], /max-age=\d{7,}/);
    assert.match(h["Content-Security-Policy"], /frame-ancestors 'none'/);
    assert.match(h["Content-Security-Policy"], /object-src 'none'/);
    assert.ok(h["Content-Security-Policy-Report-Only"].includes("default-src 'self'"));
    assert.strictEqual(h["X-Content-Type-Options"], "nosniff");
    assert.strictEqual(h["X-Frame-Options"], "DENY");
    assert.match(h["Referrer-Policy"], /strict-origin/);
    assert.ok(h["Permissions-Policy"].includes("camera=()"));
  });
});
test("debug: no leftover debug notes or console.log in the app", () => {
  const bad = [];
  for (const f of SRC) {
    const s = read(f);
    if (/TEMP:|while we debug|console\.log\(|debugger;/.test(s)) bad.push(f);
  }
  assert.deepStrictEqual(bad, []);
});
test("debug: error details from the auth service are not shown to people", () => {
  const s = read("lib/actions/auth.ts");
  assert.ok(!/error:\s*error\.message/.test(s) && !/:\s*error\.message,?\s*\n/.test(s.replace(/console\.error[^\n]*/g, "")), "auth.ts must not return raw error.message to the page");
});

// ── Email ──────────────────────────────────────────────────────────────────────
test("email: the delivery webhook refuses requests it can't verify, and without a secret it refuses everything", () => {
  const s = read("app/api/webhooks/resend/route.ts");
  assert.ok(/RESEND_WEBHOOK_SECRET/.test(s) && /503/.test(s), "must refuse when no signing secret is configured");
  assert.ok(s.indexOf("verifySvixSignature(") < s.indexOf("JSON.parse("), "the signature must be checked BEFORE the body is read as data");
});
test("email: everything goes through the outbox (saved, retried, tracked); nothing sends mail directly except the outbox", () => {
  const direct = SRC.filter((f) => f !== "lib/email-outbox.ts" && f !== "lib/email.ts" && /\bsendEmail\s*\(/.test(stripComments(read(f))));
  assert.deepStrictEqual(direct, [], "call queueEmails + deliverOutbox instead of sendEmail");
  assert.ok(!/RESEND_API_KEY/.test(SRC.filter((f) => /^\s*["']use client["']/.test(read(f))).map(read).join("\n")), "the email key must never reach the browser");
});
test("email: the outbox is closed to users (only the server writes it) and its rows are visible only to owners and admins", () => {
  const sql = read("supabase/migrations/0025_email.sql").replace(/--[^\n]*/g, "");
  assert.ok(/alter table email_outbox enable row level security/i.test(sql));
  assert.ok(/revoke insert, update, delete on email_outbox from authenticated/i.test(sql));
  assert.ok(/current_role_in_org\(organization_id\) = any \(array\['owner', 'admin'\]\)/.test(sql));
});

// ── Inventory ──────────────────────────────────────────────────────────────────
test("inventory: stock only changes through the atomic, version-checked function, and the ledger can't be edited or deleted", () => {
  const sql = read("supabase/migrations/0026_inventory.sql").replace(/--[^\n]*/g, "");
  assert.ok(/create trigger guard_stock_movements before update or delete on stock_movements/i.test(sql), "the ledger must be protected by a database guard");
  assert.ok(/raise exception 'A stock movement cannot be deleted/i.test(sql) && /raise exception 'A stock movement cannot be changed/i.test(sql));
  assert.ok(/where id = p_item and version = p_expected_version/i.test(sql), "changes must be checked against the version read");
  const bad = [];
  for (const f of SRC) {
    const s = stripComments(read(f));
    for (const m of s.matchAll(/\.from\(\s*["']stock_movements["']\s*\)([\s\S]{0,400})/g)) if (/\.(insert|delete|upsert)\(/.test(m[1].split(";")[0])) bad.push(f);
    for (const m of s.matchAll(/\.from\(\s*["']inventory_items["']\s*\)([\s\S]{0,500})/g)) {
      const stmt = m[1].split(";")[0];
      if (/\.(update|upsert|insert)\(/.test(stmt) && /(qty_on_hand|stock_value|version)\s*:/.test(stmt)) bad.push(f);
    }
  }
  assert.deepStrictEqual([...new Set(bad)], [], "stock quantity and value must only be written by apply_stock_movements");
});
test("inventory: the database functions are open to signed-in people only", () => {
  const sql = read("supabase/migrations/0026_inventory.sql").replace(/--[^\n]*/g, "");
  for (const fn of ["apply_stock_movements", "inventory_valuation", "inventory_posting_preview", "post_inventory_period"]) assert.ok(new RegExp(`grant execute on function ${fn}\\([^)]*\\) to authenticated`, "i").test(sql), `${fn} must be granted to signed-in people`);
  assert.ok(!/grant execute[^;]*\banon\b/i.test(sql));
});

test("email: the Email card is placed on the Organization page (owners and admins can see and test email)", () => {
  const page = read("app/(app)/settings/organization/page.tsx");
  assert.ok(/<EmailStatusCard\s+data=\{emailData\}/.test(page), "the page prepares the email data but never shows the card");
});

// ── Uploads ────────────────────────────────────────────────────────────────────
test("uploads: the only file input has a size limit and the server caps what it accepts", () => {
  const withFile = SRC.filter((f) => /type="file"|\.text\(\)|FormData/.test(read(f)) && /File\b|file\./.test(read(f)) && /type="file"/.test(read(f)));
  for (const f of withFile) assert.ok(/\.size\s*>/.test(read(f)), `${f} reads a file without checking its size`);
  const action = read("lib/actions/statement-import.ts");
  assert.ok(/1000|MAX_ROWS|MAX_BATCH/.test(action), "the statement import action must cap how many rows one request can carry");
});

// ── Passwords ──────────────────────────────────────────────────────────────────
test("passwords: every place a password is chosen applies the server-side password rules", () => {
  assert.ok(read("lib/actions/auth.ts").split("checkPassword(").length >= 3, "sign-up and reset must call checkPassword");
  assert.ok(read("lib/actions/account.ts").includes("checkPassword("));
  for (const f of ["lib/actions/auth.ts", "lib/actions/account.ts"]) assert.ok(/rateLimit\(/.test(read(f)), `${f} must rate limit password attempts`);
  // A log label such as "[password-update]" is fine; logging a password VALUE (or the whole form) is not.
  for (const f of ["lib/actions/auth.ts", "lib/actions/account.ts"]) {
    assert.ok(!/console\.\w+\([^)]*(parsed\.data\.\w*[pP]assword|\.newPassword|\.currentPassword|\bpassword\s*[,)]|formData|Object\.fromEntries)/.test(read(f)), `${f}: a password or form value must never be logged`);
  }
});

// ── run ─────────────────────────────────────────────────────────────────────────
(async () => {
  let failed = 0;
  for (const [name, fn] of tests) {
    try {
      await fn();
      console.log(`  PASS  ${name}`);
    } catch (e) {
      failed++;
      console.log(`  FAIL  ${name}\n        ${String(e.message).replace(/\n+/g, " | ").slice(0, 600)}`);
    }
  }
  console.log(`\n${tests.length - failed} of ${tests.length} security checks passed${failed ? `, ${failed} FAILED` : ""}.`);
  process.exit(failed ? 1 : 0);
})();
