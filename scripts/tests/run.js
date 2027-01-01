/*
 * Ledgerline regression tests. Run with:  npm test
 *
 * They check the logic that must never silently break: money arithmetic, dates, imports, and the daily job's
 * behaviour at scale (many organizations, overlapping runs, a cut-off run resuming). No database or network is
 * needed; the job is exercised against an in-memory stand-in.
 *
 * Add a test here whenever you fix a bug, so it can't come back.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const assert = require("assert");
const Module = require("module");

const root = path.resolve(__dirname, "../..");
const out = path.join(os.tmpdir(), "ledgerline-tests");
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

// ── compile the pure TypeScript modules with the compiler that ships with the project ──
const sucrase = require(path.join(root, "node_modules/sucrase"));
const compiled = {};
for (const f of ["recurring", "recurring-engine", "fetch-all", "vat", "journal-math", "balance-rec", "statement-import", "csv", "cron/maintenance", "search", "reminders", "reminders-engine", "quickbooks/documents", "payroll", "payroll-defaults", "payroll-run", "security/password", "security/redirect", "security/cookies", "security/rate-limit-core", "quickbooks/choose-connection", "quickbooks/errors", "plaid-errors", "cash-flow", "email", "email-webhook", "email-templates", "email-outbox", "notifications", "inventory", "inventory-import", "statement-import"]) {
  const src = fs.readFileSync(path.join(root, "lib", `${f}.ts`), "utf8");
  const file = path.join(out, f.replace(/\//g, "__") + ".js");
  fs.writeFileSync(file, sucrase.transform(src, { transforms: ["typescript", "imports"] }).code);
  compiled[f] = file;
}
const stubNotify = path.join(out, "notify-stub.js");
const notes = [];
fs.writeFileSync(stubNotify, `module.exports={
  notify: async (db, i) => {
    global.__notes.push(i);
    // act like the real thing: one notification row per person, never twice for the same key
    const rows = db && db.t && db.t.notifications;
    if (rows) for (const u of i.recipientIds) if (!rows.some((r) => r.user_id === u && r.dedupe_key === (i.dedupeKey ?? null)) || !i.dedupeKey) rows.push({ user_id: u, dedupe_key: i.dedupeKey ?? null });
  },
  adminEmailResolver: () => async () => new Map(),
};`);
const stubUtils = path.join(out, "utils-stub.js");
fs.writeFileSync(stubUtils, "module.exports={formatCurrency:(n,c)=>new Intl.NumberFormat('en-US',{style:'currency',currency:c}).format(n)}");
const stubEmpty = path.join(out, "empty-stub.js");
fs.writeFileSync(stubEmpty, "module.exports={}");
const stubNextServer = path.join(out, "next-server-stub.js");
fs.writeFileSync(stubNextServer, "module.exports={after:(f)=>{try{f()}catch(e){}}}");
const stubOutbox = path.join(out, "outbox-stub.js");
fs.writeFileSync(stubOutbox, "module.exports={queueEmails:async(a,r)=>global.__outbox.queue(a,r),scheduleDelivery:(a,i)=>global.__outbox.schedule(a,i)}");
const stubAdminModule = path.join(out, "admin-stub.js");
fs.writeFileSync(stubAdminModule, "module.exports={createAdminClient:()=>({tag:'admin'})}");
const stubSiteUrl = path.join(out, "site-url-stub.js");
fs.writeFileSync(stubSiteUrl, "module.exports={getSiteUrl:async()=>'https://app.test'}");
const stubQb = path.join(out, "qb-client-stub.js");
fs.writeFileSync(stubQb, "module.exports={getValidAccessToken:async()=>'t',queryQuickBooks:async()=>[]}");
global.__notes = notes;
const original = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  const map = { "@/lib/statement-import": "statement-import", "@/lib/inventory": "inventory", "@/lib/recurring": "recurring", "@/lib/fetch-all": "fetch-all", "@/lib/vat": "vat", "@/lib/payroll": "payroll" };
  if (map[request]) return compiled[map[request]];
  if (request === "@/lib/notifications") return stubNotify;
  if (request === "@/lib/utils") return stubUtils;
  if (request === "@/lib/quickbooks/client") return stubQb;
  if (request === "server-only") return stubEmpty;
  if (request === "next/server") return stubNextServer;
  if (request === "@/lib/email") return compiled["email"];
  if (request === "@/lib/email-templates") return compiled["email-templates"];
  if (request === "@/lib/email-outbox") return stubOutbox;
  if (request === "@/lib/supabase/admin") return stubAdminModule;
  if (request === "@/lib/site-url") return stubSiteUrl;
  if (request === "@/lib/reminders") return compiled["reminders"];
  return original.call(this, request, ...rest);
};
const L = (name) => require(compiled[name]);

// ── a tiny test runner ──
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

// ═══ Schedules ═══
const S = (o) => ({ frequency: "monthly", intervalCount: 1, dayOfMonth: null, weekday: null, startDate: "2026-01-01", endDate: null, ...o });

test("recurring: month-end days fall on the last day of shorter months", () => {
  const r = L("recurring");
  assert.deepStrictEqual(r.upcomingDates(S({ dayOfMonth: 31, startDate: "2026-01-15" }), "2026-01-15", 4), ["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30"]);
  assert.deepStrictEqual(r.upcomingDates(S({ dayOfMonth: 30, startDate: "2027-01-01" }), "2027-01-01", 3), ["2027-01-30", "2027-02-28", "2027-03-30"]);
});
test("recurring: leap years", () => {
  const r = L("recurring");
  assert.deepStrictEqual(r.upcomingDates(S({ dayOfMonth: 29, startDate: "2028-01-01" }), "2028-01-01", 3), ["2028-01-29", "2028-02-29", "2028-03-29"]);
  assert.deepStrictEqual(r.upcomingDates(S({ frequency: "yearly", dayOfMonth: 29, startDate: "2028-02-29" }), "2028-02-29", 3), ["2028-02-29", "2029-02-28", "2030-02-28"]);
});
test("recurring: quarterly, every N months, weekly and fortnightly", () => {
  const r = L("recurring");
  assert.deepStrictEqual(r.upcomingDates(S({ frequency: "quarterly", dayOfMonth: 15, startDate: "2026-02-01" }), "2026-02-01", 3), ["2026-02-15", "2026-05-15", "2026-08-15"]);
  assert.deepStrictEqual(r.upcomingDates(S({ intervalCount: 2, dayOfMonth: 1 }), "2026-01-01", 3), ["2026-01-01", "2026-03-01", "2026-05-01"]);
  assert.deepStrictEqual(r.upcomingDates(S({ frequency: "weekly", weekday: 5, startDate: "2026-11-05" }), "2026-11-05", 3), ["2026-11-06", "2026-11-13", "2026-11-20"]);
  assert.deepStrictEqual(r.upcomingDates(S({ frequency: "weekly", intervalCount: 2, weekday: 1, startDate: "2026-11-05" }), "2026-11-05", 3), ["2026-11-09", "2026-11-23", "2026-12-07"]);
});
test("recurring: end dates stop the schedule", () => {
  const r = L("recurring");
  const s = S({ dayOfMonth: 1, endDate: "2026-03-15" });
  assert.deepStrictEqual(r.upcomingDates(s, "2026-01-01", 10), ["2026-01-01", "2026-02-01", "2026-03-01"]);
  assert.strictEqual(r.nextRunDate(s, "2026-03-01"), null);
});
test("recurring: 'what's next' agrees with an independent day-by-day check on 600 random schedules, and stays fast on old ones", () => {
  const r = L("recurring");
  let seed = 98765;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
  const ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
  const pad = (n) => String(n).padStart(2, "0");
  const iso = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
  const add = (d, n) => { const p = new Date(d + "T00:00:00Z"); p.setUTCDate(p.getUTCDate() + n); return p.toISOString().slice(0, 10); };
  const dim = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
  const isOcc = (s, d) => {
    if (d < s.startDate || (s.endDate && d > s.endDate)) return false;
    const [y, m, day] = d.split("-").map(Number), [sy, sm, sd] = s.startDate.split("-").map(Number);
    if (s.frequency === "weekly") {
      const dt = new Date(d + "T00:00:00Z"), st = new Date(s.startDate + "T00:00:00Z");
      const first = new Date(st); first.setUTCDate(first.getUTCDate() + ((s.weekday - st.getUTCDay() + 7) % 7));
      if (dt < first || dt.getUTCDay() !== s.weekday) return false;
      return Math.round((dt - first) / 86400000 / 7) % s.intervalCount === 0;
    }
    const step = { monthly: 1, quarterly: 3, yearly: 12 }[s.frequency] * s.intervalCount;
    const apart = (y * 12 + m) - (sy * 12 + sm);
    if (apart < 0 || apart % step !== 0) return false;
    const want = s.dayOfMonth ?? sd;
    return day === (want >= 31 ? dim(y, m) : Math.min(want, dim(y, m)));
  };
  for (let i = 0; i < 600; i++) {
    const frequency = ["weekly", "monthly", "quarterly", "yearly"][ri(0, 3)];
    const s = { frequency, intervalCount: ri(1, 4), dayOfMonth: frequency === "weekly" ? null : ri(1, 31), weekday: frequency === "weekly" ? ri(0, 6) : null,
      startDate: iso(ri(2024, 2026), ri(1, 12), ri(1, 28)), endDate: rnd() < 0.3 ? iso(ri(2027, 2029), ri(1, 12), ri(1, 28)) : null };
    const after = iso(ri(2024, 2030), ri(1, 12), ri(1, 28));
    let expected = null;
    // Far enough to reach a yearly schedule's next date even when it starts years after `after` and repeats every few years.
    for (let k = 1; k <= 3700 && !expected; k++) { const d = add(after, k); if (isOcc(s, d)) expected = d; }
    assert.strictEqual(r.nextRunDate(s, after), expected, JSON.stringify({ s, after }));
  }
  const old = S({ frequency: "weekly", weekday: 5, startDate: "1900-01-05" });
  const t0 = Date.now();
  for (let i = 0; i < 20000; i++) r.nextRunDate(old, "2026-11-12");
  assert.ok(Date.now() - t0 < 1500, "nextRunDate must stay fast however old the schedule is");
});

// ═══ VAT ═══
test("vat: 7.5% splits exactly, for every amount from 0.01 to 5,000.00", () => {
  const v = L("vat");
  const g = v.vatFromGross(15000000, 750);
  assert.deepStrictEqual([g.netCents, g.vatCents], [13953488, 1046512]);
  for (let c = 1; c <= 500000; c++) {
    const x = v.vatFromGross(c, 750);
    assert.strictEqual(x.netCents + x.vatCents, c);
    assert.ok(Math.abs(x.vatCents - (c * 750) / 10750) <= 0.5000001);
  }
  assert.strictEqual(v.vatFromNet(20, 750).vatCents, 2); // 0.015 rounds half up
  assert.strictEqual(v.vatFromGross(999999999999999, 750).netCents + v.vatFromGross(999999999999999, 750).vatCents, 999999999999999);
});
test("vat: a sale's lines balance, and a tampered VAT line is caught", () => {
  const v = L("vat");
  const b = v.buildVatLines({ kind: "sale", categoryId: "professional", amountCents: 15000000, inclusive: true, ratePercent: 7.5, registered: true, settlementAccountId: "bank", mainAccountId: "rev", outputVatAccountId: "ov", inputVatAccountId: "iv" });
  assert.deepStrictEqual(v.checkVatConsistency(b.lines, "ov", "iv"), []);
  const t = b.lines.map((l) => ({ ...l })); t[2].credit = 10000;
  assert.ok(v.checkVatConsistency(t, "ov", "iv").length > 0);
});

// ═══ Journal and balance rules ═══
test("journal: debits must equal credits to the cent (0.1 + 0.2 = 0.3)", () => {
  const j = L("journal-math");
  assert.ok(j.checkJournalLines([{ accountId: "a", debit: 0.1 }, { accountId: "b", debit: 0.2 }, { accountId: "c", credit: 0.3 }]).ok);
  assert.ok(!j.checkJournalLines([{ accountId: "a", debit: 25 }, { accountId: "b", credit: 20 }]).ok);
  assert.ok(!j.checkJournalLines([{ accountId: "a", debit: 25 }]).ok);
});
test("balance reconciliation: cash and card examples reconcile; a missing item shows the gap", () => {
  const b = L("balance-rec");
  const it = (id, side, amount) => ({ id, side, amount, date: "2026-08-20", description: id });
  assert.ok(b.computeBalanceRec({ kind: "cash", statementClosing: 1000, bookClosing: 925, items: [it("f", "bank", 25), it("c", "ledger", 100)] }).reconciled);
  assert.ok(b.computeBalanceRec({ kind: "card", statementClosing: 500, bookClosing: 540, items: [it("a", "ledger", 50), it("b", "bank", 10)] }).reconciled);
  assert.strictEqual(b.computeBalanceRec({ kind: "cash", statementClosing: 1000, bookClosing: 925, items: [it("c", "ledger", 100), it("f", "bank", 17.5)] }).difference, -7.5);
});

// ═══ Statement import and CSV ═══
test("statement import: preamble, footer, quoted commas, balances, date order", () => {
  const m = L("statement-import");
  const csv = 'Account Statement\nPeriod,Aug\n\nTrans. Date,Description,Debit,Credit,Balance\n2026-08-03,"Transfer, to A","25,000.00",,"475,000.00"\n2026-08-05,Airtime,500.00,,"474,500.00"\n2026-08-05,Airtime,500.00,,"474,000.00"\n,Total,"26,000.00",,\n';
  const rows = m.parseDelimited(csv);
  const settings = m.guessSettings(rows);
  const r = m.normalizeRows(rows, settings);
  assert.strictEqual(r.rows.length, 3);
  assert.strictEqual(r.problems.length, 0);
  assert.deepStrictEqual(r.rows.map((x) => x.amount), [25000, 500, 500]);
  assert.deepStrictEqual(r.rows.map((x) => x.occurrence), [0, 0, 1]);
  assert.strictEqual(m.detectDateFormat(["25/04/2026", "05/06/2026"]).format, "dmy");
  assert.strictEqual(m.detectDateFormat(["04/25/2026"]).format, "mdy");
  assert.strictEqual(m.parseAmountCell("(1,000.50)", "."), -1000.5);
});
test("csv: text that spreadsheets would run as a formula is neutralised, numbers are left alone", () => {
  const c = L("csv");
  assert.strictEqual(c.csvCell("=cmd|x"), "'=cmd|x");
  assert.strictEqual(c.csvCell(-500), "-500");
});

test("search: typed %, _ and \\ are searched for, not treated as wildcards", () => {
  const { likePattern } = L("search");
  assert.strictEqual(likePattern("uber"), "%uber%");
  assert.strictEqual(likePattern("50%_off"), "%50\\%\\_off%");
  assert.strictEqual(likePattern("a\\b"), "%a\\\\b%");
});


// ═══ Reminders ═══
test("reminders: ISO weeks, so a weekly reminder never repeats within a week or skips a year boundary", () => {
  const { weekKey } = L("reminders");
  assert.strictEqual(weekKey("2026-01-01"), "2026-W01");
  assert.strictEqual(weekKey("2025-12-29"), "2026-W01");
  assert.strictEqual(weekKey("2026-12-31"), "2026-W53");
  assert.strictEqual(weekKey("2027-01-01"), "2026-W53");
  assert.strictEqual(weekKey("2024-12-30"), "2025-W01");
  assert.strictEqual(weekKey("2026-11-16"), weekKey("2026-11-22")); // Monday and Sunday of one week
  assert.notStrictEqual(weekKey("2026-11-22"), weekKey("2026-11-23"));
});
test("reminders: budget levels (warn at the alert share, 'over' at the limit, never for a zero limit)", () => {
  const { budgetLevel } = L("reminders");
  assert.strictEqual(budgetLevel(79.99, 100, 80), null);
  assert.strictEqual(budgetLevel(80, 100, 80), "near");
  assert.strictEqual(budgetLevel(99.99, 100, 80), "near");
  assert.strictEqual(budgetLevel(100, 100, 80), "over");
  assert.strictEqual(budgetLevel(250, 100, 80), "over");
  assert.strictEqual(budgetLevel(50, 0, 80), null);
  assert.strictEqual(budgetLevel(0.1 + 0.2, 0.3, 100), "over"); // cents, not floating point
});
test("quickbooks documents: invoices and bills are read into rows; broken records are skipped", () => {
  const d = L("quickbooks/documents");
  const item = { id: "Q1", organization_id: "O1", entity_id: "E1" };
  const inv = d.mapInvoice(item, { Id: "77", DocNumber: "INV-9", CustomerRef: { name: "Acme Ltd" }, TxnDate: "2026-10-01", DueDate: "2026-10-31", TotalAmt: 1250.5, Balance: "1250.50", CurrencyRef: { value: "NGN" } }, "NOW");
  assert.deepStrictEqual([inv.kind, inv.qb_id, inv.party_name, inv.due_date, inv.balance, inv.currency, inv.entity_id], ["invoice", "77", "Acme Ltd", "2026-10-31", 1250.5, "NGN", "E1"]);
  const bill = d.mapBill(item, { Id: 5, VendorRef: { name: "Landlord" }, DueDate: "2026-11-30T00:00:00Z", TotalAmt: 100, Balance: 100 }, "NOW");
  assert.deepStrictEqual([bill.kind, bill.party_name, bill.due_date, bill.currency], ["bill", "Landlord", "2026-11-30", "USD"]);
  assert.strictEqual(d.mapInvoice(item, { DocNumber: "no id" }), null);
  assert.strictEqual(d.mapInvoice(item, { Id: "1", TotalAmt: "abc", Balance: null }, "N").balance, 0);
  assert.ok(d.documentQuery("Invoice", null, 1).includes("WHERE Balance > '0'"));
  assert.ok(d.documentQuery("Bill", "2026-11-01T00:00:00.000Z", 1001).includes("Metadata.LastUpdatedTime >= '2026-11-01T00:00:00.000Z'"));
  assert.ok(d.documentQuery("Bill", null, 1001).includes("STARTPOSITION 1001 MAXRESULTS 1000"));
});

function makeRemindersDb({ orgs = 0, docRows = [], budgetRows = [], entities = [], exceptions = [], closeItems = [], settings = [], members = [] }) {
  const t = { reminder_settings: settings, accounts: [{ id: "ACC1", name: "Operating card" }], entities, exceptions, close_checklist_items: closeItems, organization_members: members, organizations: Array.from({ length: orgs }, (_, i) => ({ id: "O" + i, name: "Org " + i })), notifications: [] };
  const stats = { calls: 0, clock: 0 };
  const rpcs = { document_reminders: docRows, budget_status: budgetRows };
  function from(table) {
    stats.calls++; stats.clock++;
    const st = { filters: [], orders: [], range: null };
    const run = () => {
      let rows = t[table].filter((r) => st.filters.every((f) => f(r)));
      for (const [k, asc] of [...st.orders].reverse()) rows = [...rows].sort((a, b) => (a[k] < b[k] ? -1 : a[k] > b[k] ? 1 : 0) * (asc ? 1 : -1));
      if (st.range) rows = rows.slice(st.range[0], st.range[1] + 1);
      return { data: rows, error: null };
    };
    const b = {
      select() { return b; }, order(k, o) { st.orders.push([k, o?.ascending !== false]); return b; }, range(a, c) { st.range = [a, c]; return b; },
      eq(k, v) { st.filters.push((r) => r[k] === v); return b; }, neq(k, v) { st.filters.push((r) => r[k] !== v); return b; },
      in(k, v) { st.filters.push((r) => v.includes(r[k])); return b; }, lt(k, v) { st.filters.push((r) => r[k] < v); return b; },
      is(k, v) { st.filters.push((r) => (v === null ? r[k] == null : r[k] === v)); return b; },
      not(k, op, v) { st.filters.push((r) => (op === "is" && v === null ? r[k] != null : r[k] !== v)); return b; },
      then(res, rej) { Promise.resolve().then(() => { try { res(run()); } catch (e) { rej && rej(e); } }); },
    };
    return b;
  }
  return { t, from, stats, rpc: async (name) => { stats.calls++; stats.clock++; return { data: rpcs[name] ?? [], error: null }; } };
}
const remind = (db, opts) => L("reminders-engine").runReminders(db, { today: "2026-11-18", ...opts });
const team = (org) => [
  { organization_id: org, user_id: org + "-owner", role: "owner", joined_at: "x" }, { organization_id: org, user_id: org + "-acct", role: "accountant", joined_at: "x" },
  { organization_id: org, user_id: org + "-aud", role: "auditor", joined_at: "x" },
];

test("reminders: overdue invoices, bills, budgets, VAT and overdue tasks each produce one clear reminder to the right people", async () => {
  const db = makeRemindersDb({
    orgs: 1, members: team("O0"),
    docRows: [
      { organization_id: "O0", kind: "invoice", currency: "USD", n: 2, total: 1200, oldest: "2026-10-01" },
      { organization_id: "O0", kind: "invoice", currency: "NGN", n: 1, total: 300000, oldest: "2026-11-10" },
      { organization_id: "O0", kind: "bill", currency: "USD", n: 1, total: 500, oldest: "2026-11-20" },
    ],
    budgetRows: [
      { budget_id: "B1", organization_id: "O0", entity_id: "E1", account_id: "ACC1", amount: 1000, alert_percent: 80, spent: 850 },
      { budget_id: "B2", organization_id: "O0", entity_id: "E1", account_id: "ACC1", amount: 1000, alert_percent: 80, spent: 1200 },
      { budget_id: "B3", organization_id: "O0", entity_id: "E1", account_id: "ACC1", amount: 1000, alert_percent: 80, spent: 100 },
    ],
    entities: [{ id: "E1", name: "PayRoll", organization_id: "O0", vat_registered: true, archived_at: null }],
    exceptions: [{ id: "X1", assigned_to: "U9", status: "open", due_date: "2026-11-01", entities: { organization_id: "O0" } }, { id: "X2", assigned_to: "U9", status: "open", due_date: "2026-11-02", entities: { organization_id: "O0" } }],
  });
  const r = await remind(db, {});
  const byKind = (k) => global.__notes.filter((n) => n.dedupeKey.startsWith(k));
  assert.strictEqual(r.candidates, 6); // invoices, bills, 2 budgets, VAT (due 21 Nov), tasks
  assert.match(byKind("inv-overdue")[0].title, /3 invoices are overdue/);
  assert.ok(/\$1,200\.00 and/.test(byKind("inv-overdue")[0].body), "amounts in different currencies are shown separately, never added");
  assert.strictEqual(byKind("budget:B1")[0].dedupeKey, "budget:B1:2026-11:near");
  assert.strictEqual(byKind("budget:B2")[0].dedupeKey, "budget:B2:2026-11:over");
  assert.strictEqual(byKind("budget:B3").length, 0);
  assert.match(byKind("vat:")[0].title, /VAT return for PayRoll is due/);
  assert.deepStrictEqual(byKind("tasks-overdue")[0].recipientIds, ["U9"]);
  assert.deepStrictEqual(byKind("inv-overdue")[0].recipientIds.sort(), ["O0-acct", "O0-owner"], "the auditor is not nagged");
});
test("reminders: a reminder is sent once; a second run the same day does nothing, and invoices come round again the following week", async () => {
  const docRows = [{ organization_id: "O0", kind: "invoice", currency: "USD", n: 1, total: 50, oldest: "2026-10-01" }];
  const db = makeRemindersDb({ orgs: 1, members: team("O0"), docRows });
  const first = await remind(db, {});
  assert.strictEqual(first.sent, 1);
  const again = await remind(db, {});
  assert.strictEqual(again.sent, 0);
  assert.strictEqual(again.skippedAlreadySent, 1);
  assert.strictEqual((await remind(db, { today: "2026-11-20" })).sent, 0); // same ISO week
  assert.strictEqual((await remind(db, { today: "2026-11-23" })).sent, 1); // next Monday: a fresh reminder
});
test("reminders: an organization that turned a reminder off does not get it", async () => {
  const db = makeRemindersDb({
    orgs: 2, members: [...team("O0"), ...team("O1")],
    settings: [{ organization_id: "O0", budgets: false, vat: true, tasks: true }],
    budgetRows: [
      { budget_id: "B1", organization_id: "O0", entity_id: "E1", account_id: "ACC1", amount: 100, alert_percent: 80, spent: 500 },
      { budget_id: "B2", organization_id: "O1", entity_id: "E2", account_id: "ACC1", amount: 100, alert_percent: 80, spent: 500 },
    ],
  });
  global.__notes.length = 0;
  await remind(db, {});
  assert.deepStrictEqual(global.__notes.filter((n) => n.dedupeKey.startsWith("budget:")).map((n) => n.organizationId), ["O1"]);
});
test("reminders: 3,000 organizations with overdue invoices and bills need only a couple of hundred database calls in total", async () => {
  const docRows = [];
  const members = [];
  for (let o = 0; o < 3000; o++) {
    docRows.push({ organization_id: "O" + o, kind: "invoice", currency: "USD", n: 3, total: 900, oldest: "2026-10-01" }, { organization_id: "O" + o, kind: "bill", currency: "USD", n: 2, total: 400, oldest: "2026-11-19" });
    members.push(...team("O" + o));
  }
  const db = makeRemindersDb({ orgs: 3000, docRows, members });
  global.__notes.length = 0;
  const t0 = Date.now();
  const r = await remind(db, {});
  assert.strictEqual(r.sent, 6000);
  assert.ok(db.stats.calls < 400, `too many database calls: ${db.stats.calls}`);
  assert.ok(db.stats.calls / r.sent < 0.1);
  const again = await remind(db, {});
  assert.strictEqual(again.sent, 0);
  assert.strictEqual(again.skippedAlreadySent, 6000);
  assert.ok(Date.now() - t0 < 20000);
});
test("reminders: a run cut off by its time budget is finished by the next run, with nothing sent twice", async () => {
  const docRows = [];
  const members = [];
  for (let o = 0; o < 600; o++) { docRows.push({ organization_id: "O" + o, kind: "invoice", currency: "USD", n: 1, total: 10, oldest: "2026-10-01" }); members.push(...team("O" + o)); }
  const db = makeRemindersDb({ orgs: 600, docRows, members });
  global.__notes.length = 0;
  const realNow = Date.now;
  let ticks = 0;
  Date.now = () => ticks; // each reminder sent costs one virtual millisecond
  const orig = global.__notes.push.bind(global.__notes);
  global.__notes.push = (...a) => { ticks++; return orig(...a); };
  let r1;
  try { r1 = await remind(db, { deadlineAt: 250 }); } finally { Date.now = realNow; global.__notes.push = orig; }
  assert.ok(r1.timedOut && r1.sent > 0 && r1.sent < 600, `sent ${r1.sent}`);
  const r2 = await remind(db, {});
  assert.strictEqual(r1.sent + r2.sent, 600);
  const keys = global.__notes.map((n) => n.dedupeKey);
  assert.strictEqual(new Set(keys).size, keys.length, "no reminder was sent twice");
});


// ═══ Payroll ═══
const payrollRules = () => L("payroll-defaults").parseRules(L("payroll-defaults").NIGERIA_2026_RULES).rules;
const N = (naira) => Math.round(naira * 100);
const item = (o) => ({ id: "i" + Math.random(), name: "Basic salary", kind: "earning", amountCents: 0, taxable: true, pensionable: true, basic: true, ...o });

test("payroll: income tax bands match the published Nigerian figures", () => {
  const { bandsTax } = L("payroll");
  const r = payrollRules();
  assert.strictEqual(bandsTax(N(800000), r.bands), 0);
  assert.strictEqual(bandsTax(N(3000000), r.bands), N(330000));
  assert.strictEqual(bandsTax(N(13200000), r.bands), N(2202000));
  assert.strictEqual(bandsTax(N(15000000), r.bands), N(2580000));
  assert.strictEqual(bandsTax(N(60000000), r.bands), N(12930000)); // runs through every band, including the 25% above N50m
  assert.strictEqual(bandsTax(0, r.bands), 0);
});
test("payroll: a published worked example (N3.6m a year, pension, housing fund and N600,000 rent) gives N348,360 a year", () => {
  const { computePayroll } = L("payroll");
  const rules = { ...payrollRules(), nhfBp: 250 };
  const r = computePayroll({ items: [item({ amountCents: N(300000) })], annualRentCents: N(600000) }, rules);
  assert.strictEqual(r.pensionEmployeeCents, N(24000));
  assert.strictEqual(r.nhfCents, N(7500));
  assert.strictEqual(r.rentReliefAnnualCents, N(120000)); // 20% of 600,000, under the 500,000 cap
  assert.strictEqual(r.chargeableAnnualCents, N(3102000));
  assert.strictEqual(r.payeCents * 12, N(348360));
});
test("payroll: rent relief is capped, and an employee on the minimum wage pays no income tax", () => {
  const { computePayroll } = L("payroll");
  const rules = payrollRules();
  assert.strictEqual(computePayroll({ items: [item({ amountCents: N(900000), pensionable: false })], annualRentCents: N(9000000) }, rules).rentReliefAnnualCents, N(500000));
  assert.strictEqual(computePayroll({ items: [item({ amountCents: N(70000), pensionable: false })] }, rules).payeCents, 0);
  assert.ok(computePayroll({ items: [item({ amountCents: N(70001), pensionable: false })] }, rules).payeCents > 0);
});
test("payroll: employees who join or leave mid-month are paid for the days they worked, one-off items are not scaled", () => {
  const { prorationFor, computePayroll } = L("payroll");
  assert.deepStrictEqual(prorationFor("2020-01-01", null, "2026-11-01"), { num: 30, den: 30 });
  assert.deepStrictEqual(prorationFor("2026-11-16", null, "2026-11-01"), { num: 15, den: 30 });
  assert.deepStrictEqual(prorationFor("2020-01-01", "2026-11-10", "2026-11-01"), { num: 10, den: 30 });
  assert.deepStrictEqual(prorationFor("2026-12-01", null, "2026-11-01"), { num: 0, den: 30 });
  assert.deepStrictEqual(prorationFor("2020-01-01", "2026-10-31", "2026-11-01"), { num: 0, den: 30 });
  assert.deepStrictEqual(prorationFor("2026-02-10", null, "2026-02-01"), { num: 19, den: 28 });
  const r = computePayroll({ items: [item({ amountCents: N(300000) })], adjustments: [item({ name: "Bonus", amountCents: N(50000), basic: false, pensionable: false })], proration: { num: 15, den: 30 } }, payrollRules());
  assert.strictEqual(r.grossCents, N(150000) + N(50000));
});
test("payroll: every payslip adds up to the kobo and the journal always balances (6,000 random employees)", () => {
  const { computePayroll, sumResults, buildPayrollJournal, PAYROLL_ACCOUNT_ROLES } = L("payroll");
  const rules = { ...payrollRules(), nhfBp: 250 };
  const accounts = Object.fromEntries(PAYROLL_ACCOUNT_ROLES.map((r) => [r.role, "acc-" + r.role]));
  let seed = 4242; const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
  const results = [];
  for (let i = 0; i < 6000; i++) {
    const items = [item({ amountCents: Math.round(rnd() * 80000000) + 5000000 }), item({ name: "Housing", basic: false, amountCents: Math.round(rnd() * 20000000) }), item({ name: "Meal", basic: false, pensionable: false, taxable: rnd() < 0.5, amountCents: Math.round(rnd() * 3000000) })];
    if (rnd() < 0.4) items.push(item({ name: "Loan", kind: "deduction", amountCents: Math.round(rnd() * 4000000), basic: false, pensionable: false }));
    const r = computePayroll({ items, annualRentCents: rnd() < 0.5 ? Math.round(rnd() * 200000000) : 0, proration: rnd() < 0.2 ? { num: Math.floor(rnd() * 28) + 1, den: 30 } : undefined, adjustments: rnd() < 0.2 ? [item({ name: "Bonus", basic: false, amountCents: Math.round(rnd() * 5000000) })] : [] }, rules);
    assert.strictEqual(r.netCents + r.payeCents + r.pensionEmployeeCents + r.nhfCents + r.otherDeductionsCents, r.grossCents);
    assert.strictEqual(r.employerCostCents, r.grossCents + r.pensionEmployerCents + r.nsitfCents + r.itfCents);
    results.push(r);
  }
  const totals = sumResults(results);
  const j = buildPayrollJournal(totals, accounts);
  assert.deepStrictEqual(j.problems, []);
  assert.strictEqual(j.lines.reduce((n, l) => n + Math.round(l.debit * 100), 0), j.lines.reduce((n, l) => n + Math.round(l.credit * 100), 0));
});
test("payroll: a missing account or negative net pay is reported, never hidden", () => {
  const { computePayroll, sumResults, buildPayrollJournal } = L("payroll");
  const r = computePayroll({ items: [item({ amountCents: N(100000) }), item({ name: "Advance", kind: "deduction", amountCents: N(500000), basic: false, pensionable: false })] }, payrollRules());
  assert.ok(r.netCents < 0 && r.warnings.some((w) => /negative/.test(w)));
  const j = buildPayrollJournal(sumResults([r]), { salaries_expense: "a" });
  assert.ok(j.problems.length > 0);
});
test("payroll: 20,000 employees are worked out in a fraction of a second", () => {
  const { computePayroll } = L("payroll");
  const rules = payrollRules();
  const t0 = Date.now();
  for (let i = 0; i < 20000; i++) computePayroll({ items: [item({ amountCents: 40000000 + i * 100 }), item({ name: "Transport", basic: false, amountCents: 3000000 })], annualRentCents: 90000000 }, rules);
  assert.ok(Date.now() - t0 < 3000, "payroll arithmetic must stay fast for large employers");
});
test("payroll rules: the starting rules are valid; wrong bands or rates are rejected with a clear reason", () => {
  const { parseRules, NIGERIA_2026_RULES } = L("payroll-defaults");
  assert.deepStrictEqual(parseRules(NIGERIA_2026_RULES).problems, []);
  assert.ok(parseRules({ ...NIGERIA_2026_RULES, bands: [{ upTo: 500000, ratePercent: 10 }, { upTo: 100000, ratePercent: 20 }, { upTo: null, ratePercent: 25 }] }).problems.length > 0);
  assert.ok(parseRules({ ...NIGERIA_2026_RULES, bands: [{ upTo: 500000, ratePercent: 10 }] }).problems.some((p) => /last tax band/.test(p)));
  assert.ok(parseRules({ ...NIGERIA_2026_RULES, pensionEmployeePercent: 180 }).problems.length > 0);
  assert.ok(parseRules(null).problems.length > 0);
});
test("payroll run: 5,000 employees become lines whose sum equals the run totals; leavers and joiners are handled; adjustments are kept", () => {
  const { buildRunLines, totalsFromLines } = L("payroll-run");
  const rules = payrollRules();
  const employees = [];
  for (let i = 0; i < 5000; i++) {
    employees.push({ id: "E" + i, full_name: "Employee " + i, employee_number: String(1000 + i), job_title: "Staff", hire_date: i % 50 === 0 ? "2026-11-16" : "2020-01-01", termination_date: i % 70 === 35 ? "2026-11-10" : null, annual_rent: i % 3 === 0 ? 600000 : 0,
      pay_items: [{ id: "b", name: "Basic salary", kind: "earning", amount: 150000 + (i % 40) * 5000, taxable: true, pensionable: true, basic: true }, { id: "h", name: "Housing", kind: "earning", amount: 60000, taxable: true, pensionable: true }, { id: "t", name: "Transport", kind: "earning", amount: 30000, taxable: true, pensionable: true }] });
  }
  employees.push({ id: "NEW", full_name: "Starts next month", employee_number: "X", job_title: null, hire_date: "2026-12-01", termination_date: null, annual_rent: 0, pay_items: [{ id: "b", name: "Basic", kind: "earning", amount: 100000, basic: true, pensionable: true }] });
  const t0 = Date.now();
  const adj = new Map([["E10", [{ id: "a1", name: "Bonus", kind: "earning", amount: 25000, taxable: true, pensionable: false }]]]);
  const { lines, skipped } = buildRunLines(employees, rules, "2026-11-01", adj);
  assert.ok(Date.now() - t0 < 3000);
  assert.strictEqual(skipped, 1);
  assert.strictEqual(lines.length, 5000);
  const totals = totalsFromLines(lines);
  const sum = (k) => Math.round(lines.reduce((n, l) => n + Math.round(l[k] * 100), 0));
  assert.strictEqual(totals.netCents, sum("net"));
  assert.strictEqual(totals.grossCents, totals.payeCents + totals.pensionEmployeeCents + totals.nhfCents + totals.otherDeductionsCents + totals.netCents);
  const e10 = lines.find((l) => l.employee_id === "E10");
  assert.ok(e10.breakdown.earnings.some((x) => x.name === "Bonus" && x.amount === 25000));
  const joiner = lines.find((l) => l.employee_id === "E50"); // joined 16 Nov: 15 of 30 days
  assert.deepStrictEqual([joiner.proration_num, joiner.proration_den], [15, 30]);
  const leaver = lines.find((l) => l.employee_id === "E35"); // left 10 Nov: 10 of 30 days
  assert.deepStrictEqual([leaver.proration_num, leaver.proration_den], [10, 30]);
});


// ═══ Security building blocks ═══
test("security: the password rules reject weak passwords and accept strong ones", () => {
  const { checkPassword } = L("security/password");
  assert.ok(checkPassword("short1"), "too short");
  assert.ok(checkPassword("123456789"), "9 characters is below the minimum");
  assert.ok(checkPassword("1234567890"), "only numbers");
  assert.ok(checkPassword("aaaaaaaaaaaa"), "one repeated character");
  for (const weak of ["password", "Password123!", "qwerty123456", "Letmein2024", "ledgerline1", "Welcome123!!", "iloveyou99"]) assert.ok(checkPassword(weak + "xx".slice(0, Math.max(0, 10 - weak.length))), `${weak} is too common`);
  assert.ok(checkPassword("adebayo-ledger-2026", { email: "adebayo@sysfinance.com" }), "contains the email name");
  assert.ok(checkPassword("x".repeat(129)), "far too long");
  assert.strictEqual(checkPassword("correct-horse-battery-staple"), null);
  assert.strictEqual(checkPassword("Tr0ub4dor&3xK"), null);
});
test("security: only in-app paths are accepted as a place to go next (no open redirect)", () => {
  const { safeNextPath } = L("security/redirect");
  for (const ok of ["/dashboard", "/payroll/runs/abc?x=1", "/reset-password", "/journal-entries?status=draft#top"]) assert.strictEqual(safeNextPath(ok), ok);
  for (const bad of ["//evil.com", "https://evil.com", "http://evil.com/x", "/\\evil.com", "javascript:alert(1)", "/javascript:alert(1)", "evil.com", "", "/a\nb", "/ok\\evil", null, undefined, "/" + "a".repeat(600)]) assert.strictEqual(safeNextPath(bad), "/dashboard", `should reject ${JSON.stringify(bad)}`);
  assert.strictEqual(safeNextPath("//evil.com", "/login"), "/login");
});
test("security: session cookies are httpOnly, SameSite and (in production) Secure, and keep their lifetime", () => {
  const { hardenCookieOptions } = L("security/cookies");
  const prod = hardenCookieOptions({ maxAge: 3600, httpOnly: false, sameSite: "none", secure: false }, true);
  assert.deepStrictEqual([prod.httpOnly, prod.secure, prod.sameSite, prod.path, prod.maxAge], [true, true, "lax", "/", 3600]);
  assert.strictEqual(hardenCookieOptions(undefined, false).secure, false);
  assert.strictEqual(hardenCookieOptions({}, true).httpOnly, true);
});
test("security: the rate limiter never stores a raw email or IP, treats case alike, and fails open only when the database can't answer", () => {
  const { limiterKey, interpretRate, tooManyMessage } = L("security/rate-limit-core");
  const k = limiterKey("login-email", "Person@Example.com");
  assert.ok(!/person|example/i.test(k));
  assert.strictEqual(k, limiterKey("login-email", " person@example.com "));
  assert.notStrictEqual(k, limiterKey("reset-email", "person@example.com"));
  assert.notStrictEqual(k, limiterKey("login-email", "other@example.com"));
  assert.deepStrictEqual(interpretRate({ allowed: false, retry_after: 125 }), { ok: false, retryAfter: 125 });
  assert.deepStrictEqual(interpretRate({ allowed: true, retry_after: 0 }), { ok: true, retryAfter: 0 });
  assert.deepStrictEqual(interpretRate(null), { ok: true, retryAfter: 0 });
  assert.deepStrictEqual(interpretRate({}), { ok: true, retryAfter: 0 });
  assert.match(tooManyMessage(61), /2 minutes/);
  assert.match(tooManyMessage(5), /1 minute\b/);
});


// ═══ Connections and their error messages ═══
test("quickbooks connection: a dead or replaced connection is never chosen, so one entity can't be stuck on a stale one", () => {
  const { chooseConnection } = L("quickbooks/choose-connection");
  const items = [
    { id: "OLD", realm_id: "R", entity_id: null, status: "active", created_at: "2026-08-01" },
    { id: "STALE", realm_id: "R", entity_id: null, status: "revoked", created_at: "2026-09-01" },
    { id: "NEW", realm_id: "R", entity_id: null, status: "active", created_at: "2026-10-01" },
    { id: "FORE", realm_id: "R2", entity_id: "E1", status: "active", created_at: "2026-07-01" },
  ];
  assert.strictEqual(chooseConnection(items, "E9", "STALE").id, "NEW", "the entity's old connection is dead, so use the live shared one");
  assert.strictEqual(chooseConnection(items, "E9", null).id, "NEW", "newest live shared connection wins");
  assert.strictEqual(chooseConnection(items, "E1", "OLD").id, "FORE", "a live connection made for this entity comes first");
  assert.strictEqual(chooseConnection(items, "E9", "OLD").id, "OLD", "a live connection its accounts came from is kept");
  assert.strictEqual(chooseConnection([{ id: "X", realm_id: "R", entity_id: null, status: "revoked" }], "E1", null), null);
  assert.strictEqual(chooseConnection([{ id: "Y", realm_id: "R", entity_id: null }], "E1", null).id, "Y", "a missing status counts as live");
});
test("quickbooks errors: the 3100 reply becomes a sentence with the next step, and raw JSON is never shown", () => {
  const { describeQuickBooksError } = L("quickbooks/errors");
  const raw = 'QuickBooks query failed: 403 {"warnings":null,"intuitObject":null,"fault":{"error":[{"message":"message=ApplicationAuthorizationFailed; errorCode=003100; statusCode=403","detail":"","code":"3100","element":null}],"type":"SERVICE"},"report":null,"requestId":null}';
  const msg = describeQuickBooksError(raw);
  assert.match(msg, /reconnect it/i);
  assert.match(msg, /code 003100/);
  assert.ok(!msg.includes("{") && !msg.includes("intuitObject"));
  assert.match(describeQuickBooksError("QuickBooks query failed: 401 AuthenticationFailed"), /expired/i);
  assert.match(describeQuickBooksError("QuickBooks query failed: 429 ThrottleExceeded"), /busy/i);
  assert.match(describeQuickBooksError("something strange"), /returned an error/i);
  assert.strictEqual(describeQuickBooksError(undefined, "Could not reach QuickBooks."), "Could not reach QuickBooks.");
});
test("bank errors: Plaid's reason is explained with its code, and the request (which holds the access token) is never shown", () => {
  const { describePlaidError } = L("plaid-errors");
  const make = (code) => ({ message: "Request failed with status code 400", config: { data: JSON.stringify({ access_token: "access-sandbox-SECRET" }) }, response: { status: 400, data: { error_type: "ITEM_ERROR", error_code: code, error_message: "…" } } });
  assert.match(describePlaidError(make("ITEM_LOGIN_REQUIRED")), /sign in again.*ITEM_LOGIN_REQUIRED/s);
  assert.match(describePlaidError(make("INVALID_ACCESS_TOKEN")), /no longer valid/);
  assert.match(describePlaidError(make("PRODUCT_NOT_READY")), /still preparing/);
  assert.match(describePlaidError(make("SOMETHING_NEW")), /SOMETHING_NEW/);
  for (const code of ["ITEM_LOGIN_REQUIRED", "SOMETHING_NEW"]) assert.ok(!describePlaidError(make(code)).includes("SECRET"));
  assert.match(describePlaidError({ message: "boom" }), /Could not reach the bank service/);
  assert.match(describePlaidError({ response: { status: 400, data: {} } }), /status 400/);
});


// ═══ The cash flow chart ═══
test("cash flow chart: weekly points add up to the daily totals, for months of every length", () => {
  const { bucketDaily } = L("cash-flow");
  for (const days of [28, 29, 30, 31]) {
    const daily = Array.from({ length: days }, (_, i) => ({ in: (i % 5) * 100.25, out: (i % 3) * 40.5 }));
    const weekly = bucketDaily(daily, "week");
    assert.deepStrictEqual(weekly.map((w) => w.startDay), [1, 8, 15, 22, 29].filter((d) => d <= days));
    assert.strictEqual(weekly[weekly.length - 1].endDay, days);
    const sum = (rows, k) => Math.round(rows.reduce((n, r) => n + r[k], 0) * 100);
    assert.strictEqual(sum(weekly, "in"), sum(daily, "in"));
    assert.strictEqual(sum(weekly, "out"), sum(daily, "out"));
    const perDay = bucketDaily(daily, "day");
    assert.strictEqual(perDay.length, days);
    assert.deepStrictEqual([perDay[0].startDay, perDay[0].endDay], [1, 1]);
  }
});
test("cash flow chart: the axis rounds up to tidy values", () => {
  const { niceScale, compactMoney } = L("cash-flow");
  assert.deepStrictEqual(niceScale(15500), { step: 5000, max: 20000 });
  assert.deepStrictEqual(niceScale(508.44), { step: 200, max: 800 });
  assert.ok(niceScale(0).max > 0);
  for (const v of [1, 7, 99, 1234, 15500, 99999, 2500000]) assert.ok(niceScale(v).max >= v, `${v} must fit under the top of the axis`);
  assert.strictEqual(compactMoney(20000), "20K");
  assert.strictEqual(compactMoney(1500), "1.5K");
  assert.strictEqual(compactMoney(0), "0");
});
test("cash flow chart: the smooth curve never swings past its points (it can't dip below zero between quiet days)", () => {
  const { monotoneSegments, linePath, areaPath } = L("cash-flow");
  let seed = 77; const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
  const bez = (a, b, c, d, t) => (1 - t) ** 3 * a + 3 * (1 - t) ** 2 * t * b + 3 * (1 - t) * t * t * c + t ** 3 * d;
  const cases = [[100, 100, 10, 100, 100], [200, 200, 200, 200], [200, 50, 200], [0, 100, 0, 100, 0]];
  for (let k = 0; k < 300; k++) cases.push(Array.from({ length: 2 + Math.floor(rnd() * 9) }, () => (rnd() < 0.4 ? 200 : Math.round(rnd() * 200))));
  for (const ys of cases) {
    const segs = monotoneSegments(ys.map((y, i) => ({ x: i * 50, y })));
    assert.strictEqual(segs.length, ys.length - 1);
    segs.forEach((s) => {
      const lo = Math.min(s.p0.y, s.p1.y) - 1e-9, hi = Math.max(s.p0.y, s.p1.y) + 1e-9;
      for (let i = 0; i <= 100; i++) { const y = bez(s.p0.y, s.c1.y, s.c2.y, s.p1.y, i / 100); assert.ok(y >= lo && y <= hi, `curve overshoots: ${JSON.stringify(ys)}`); }
      assert.ok(s.c1.x >= s.p0.x && s.c2.x <= s.p1.x, "the curve must not double back");
    });
  }
  assert.strictEqual(monotoneSegments([{ x: 0, y: 1 }]).length, 0);
  assert.strictEqual(linePath([]), "");
  const segs = monotoneSegments([{ x: 0, y: 10 }, { x: 50, y: 5 }, { x: 100, y: 8 }]);
  assert.match(linePath(segs), /^M0,10 C/);
  assert.match(areaPath(segs, 200), /L100,200 L0,200 Z$/);
});


// ═══ Email ═══
const { createHmac } = require("crypto");
const withEnv = async (vars, fn) => {
  const saved = {};
  for (const k of Object.keys(vars)) { saved[k] = process.env[k]; if (vars[k] === undefined) delete process.env[k]; else process.env[k] = vars[k]; }
  try { return await fn(); } finally { for (const k of Object.keys(saved)) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } }
};

test("email: setup is detected, and test mode (Resend's shared address) is flagged", () => {
  const { emailConfig } = L("email");
  assert.strictEqual(emailConfig({}).configured, false);
  const testMode = emailConfig({ RESEND_API_KEY: "k" });
  assert.deepStrictEqual([testMode.configured, testMode.sandbox, /onboarding@resend\.dev/.test(testMode.from)], [true, true, true]);
  assert.strictEqual(emailConfig({ RESEND_API_KEY: "k", EMAIL_FROM: "Ledgerline <notifications@acme.com>" }).sandbox, false);
  assert.strictEqual(emailConfig({ RESEND_API_KEY: "k", EMAIL_FROM: "X <a@resend.dev>" }).sandbox, true);
  assert.strictEqual(emailConfig({ RESEND_API_KEY: "k", EMAIL_FROM: "A <a@acme.com>", EMAIL_REPLY_TO: "help@acme.com" }).replyTo, "help@acme.com");
});
test("email: a pasted key is tidied, and a badly shaped key is described without ever showing it", async () => {
  const { cleanApiKey, apiKeyProblem, sendEmail } = L("email");
  // Pretend keys are assembled here, so no key-shaped text sits in the source code.
  const good = ["re", "abc123def456ghi789jkl"].join("_");
  const wrongPrefix = ["sk", "live", "abc123def456ghi789jkl"].join("_");
  const short = ["re", "abc"].join("_");
  assert.strictEqual(cleanApiKey(`  "${good}"\n`), good);
  assert.strictEqual(cleanApiKey(good), good);
  assert.strictEqual(cleanApiKey(undefined), "");
  assert.strictEqual(apiKeyProblem(undefined), null, "no key is a different message (not set up)");
  assert.strictEqual(apiKeyProblem(good), null);
  assert.strictEqual(apiKeyProblem(`"${good}"`), null, "quotes are removed automatically");
  assert.match(apiKeyProblem(wrongPrefix), /start with “re_”/);
  assert.match(apiKeyProblem(good.slice(0, 10) + " " + good.slice(10)), /space/);
  assert.match(apiKeyProblem(short), /too short/);
  for (const bad of [wrongPrefix, short]) assert.ok(!String(apiKeyProblem(bad)).includes(bad.slice(3)), "the key must never appear in the message");
  let auth;
  await sendEmail({ to: "a@b.com", subject: "s", html: "h", text: "t" }, { env: { RESEND_API_KEY: ` "${good}" ` }, fetch: async (_u, init) => { auth = init.headers.Authorization; return { ok: true, status: 200, json: async () => ({ id: "x" }) }; } });
  assert.strictEqual(auth, `Bearer ${good}`, "quotes and spaces are not sent to Resend");
});
test("email: a send is built correctly, and every kind of failure says whether trying again could help", async () => {
  const { sendEmail } = L("email");
  const env = { RESEND_API_KEY: "key_123", EMAIL_FROM: "Ledgerline <n@acme.com>", EMAIL_REPLY_TO: "help@acme.com" };
  const respond = (status, body) => async () => ({ ok: status < 300, status, json: async () => body });
  let seen;
  const ok = await sendEmail({ to: "a@b.com", subject: "Hi", html: "<p>Hi</p>", text: "Hi", idempotencyKey: "row-1" }, { env, fetch: async (url, init) => { seen = { url, init }; return { ok: true, status: 200, json: async () => ({ id: "re_1" }) }; } });
  assert.deepStrictEqual(ok, { ok: true, id: "re_1" });
  assert.strictEqual(seen.url, "https://api.resend.com/emails");
  assert.strictEqual(seen.init.headers.Authorization, "Bearer key_123");
  assert.strictEqual(seen.init.headers["Idempotency-Key"], "row-1");
  const sent = JSON.parse(seen.init.body);
  assert.deepStrictEqual([sent.from, sent.to, sent.subject, sent.reply_to], ["Ledgerline <n@acme.com>", ["a@b.com"], "Hi", "help@acme.com"]);
  const input = { to: "a@b.com", subject: "s", html: "h", text: "t" };
  const fail = (status, body) => sendEmail(input, { env, fetch: respond(status, body) });
  assert.strictEqual((await fail(429, { message: "Too many" })).retryable, true);
  assert.strictEqual((await fail(503, {})).retryable, true);
  const bad = await fail(422, { message: "Invalid `to` field" });
  assert.deepStrictEqual([bad.ok, bad.retryable], [false, false]);
  assert.match(bad.error, /isn't valid/);
  const testMode = await fail(403, { message: "You can only send testing emails to your own email address (owner@x.com)." });
  assert.match(testMode.error, /test mode/i);
  assert.match((await fail(403, { message: "The acme.com domain is not verified." })).error, /domain isn't verified/);
  assert.match((await fail(401, { message: "API key is invalid" })).error, /RESEND_API_KEY/);
  const offline = await sendEmail(input, { env, fetch: async () => { throw new Error("ENOTFOUND"); } });
  assert.deepStrictEqual([offline.ok, offline.retryable], [false, true]);
  const slow = await sendEmail(input, { env, fetch: async () => { const e = new Error("aborted"); e.name = "AbortError"; throw e; } });
  assert.match(slow.error, /too long/);
  const notSetUp = await sendEmail(input, { env: {} });
  assert.deepStrictEqual([notSetUp.ok, notSetUp.retryable], [false, true]);
});
test("email: webhook signatures are verified, so nobody can post fake delivery or bounce events", () => {
  const { verifySvixSignature, parseEmailEvent } = L("email-webhook");
  const secret = "whsec_" + Buffer.from("a-very-secret-signing-key").toString("base64");
  const body = JSON.stringify({ type: "email.delivered", data: { email_id: "re_1" } });
  const now = 1_800_000_000_000;
  const ts = String(Math.floor(now / 1000));
  const sign = (id, t, b, sec = secret) => "v1," + createHmac("sha256", Buffer.from(sec.slice(6), "base64")).update(`${id}.${t}.${b}`).digest("base64");
  const base = { secret, id: "msg_1", timestamp: ts, body, now };
  assert.strictEqual(verifySvixSignature({ ...base, signature: sign("msg_1", ts, body) }), true);
  assert.strictEqual(verifySvixSignature({ ...base, signature: "v1,AAAA " + sign("msg_1", ts, body) }), true, "one good signature among several");
  assert.strictEqual(verifySvixSignature({ ...base, body: body.replace("delivered", "bounced"), signature: sign("msg_1", ts, body) }), false, "tampered body");
  assert.strictEqual(verifySvixSignature({ ...base, signature: sign("msg_1", ts, body, "whsec_" + Buffer.from("other-key").toString("base64")) }), false, "wrong secret");
  const old = String(Math.floor(now / 1000) - 3600);
  assert.strictEqual(verifySvixSignature({ ...base, timestamp: old, signature: sign("msg_1", old, body) }), false, "replayed old message");
  assert.strictEqual(verifySvixSignature({ ...base, signature: null }), false);
  assert.strictEqual(verifySvixSignature({ ...base, id: null, signature: sign("msg_1", ts, body) }), false);
  assert.strictEqual(verifySvixSignature({ ...base, secret: "", signature: sign("msg_1", ts, body) }), false);
  assert.strictEqual(verifySvixSignature({ ...base, signature: sign("msg_1", ts, body).replace("v1,", "v2,") }), false);
  assert.deepStrictEqual(parseEmailEvent({ type: "email.delivered", data: { email_id: "re_1" } }), { status: "delivered", providerId: "re_1", detail: null });
  assert.strictEqual(parseEmailEvent({ type: "email.bounced", data: { email_id: "re_2", bounce: { message: "Mailbox full" } } }).detail, "Mailbox full");
  assert.strictEqual(parseEmailEvent({ type: "email.complained", data: { email_id: "re_3" } }).status, "bounced");
  assert.strictEqual(parseEmailEvent({ type: "email.opened", data: { email_id: "re_4" } }), null);
  assert.strictEqual(parseEmailEvent({ type: "email.delivered" }), null);
  assert.strictEqual(parseEmailEvent(null), null);
});
test("email: the member and system emails escape what people typed and carry a working link", () => {
  const { welcomeEmail, memberRoleChangedEmail, memberRemovedEmail, testEmail } = L("email-templates");
  const evil = '<script>alert(1)</script> & "Co"';
  for (const m of [welcomeEmail({ organizationName: evil, roleLabel: "Controller", link: "https://app.test/login" }), memberRoleChangedEmail({ organizationName: evil, roleLabel: "Auditor", changedBy: evil, link: "https://app.test/dashboard" }), memberRemovedEmail({ organizationName: evil, removedBy: evil }), testEmail({ organizationName: evil, sandbox: true, link: "https://app.test/x" })]) {
    assert.ok(!m.html.includes("<script>"), "raw script tag in an email");
    assert.ok(m.html.includes("&lt;script&gt;"));
    assert.ok(m.subject.length > 5 && m.text.length > 20);
  }
  assert.match(welcomeEmail({ organizationName: "Acme", roleLabel: "Accountant", link: "https://app.test/login" }).html, /href="https:\/\/app\.test\/login"/);
  assert.ok(!/href=/.test(memberRemovedEmail({ organizationName: "Acme", removedBy: "x@y.com" }).html), "a removed person gets no sign-in button");
  assert.match(testEmail({ organizationName: "Acme", sandbox: true, link: "https://app.test" }).text, /test mode/);
});

function fakeOutboxDb(seedRows = []) {
  const rows = seedRows.map((r, i) => ({ id: "r" + i, status: "pending", attempts: 0, next_attempt_at: "2026-12-01T00:00:00.000Z", locked_at: null, provider_id: null, last_error: null, dedupe_key: null, to_email: "a@b.com", subject: "s", html: "h", text_body: "t", ...r }));
  let n = rows.length;
  const orMatch = (str, row) => {
    const m = str.match(/^and\(status\.in\.\(([^)]*)\),next_attempt_at\.lte\.([^)]*)\),and\(status\.eq\.sending,locked_at\.lt\.([^)]*)\)$/);
    if (!m) throw new Error("unexpected filter string: " + str);
    const [, list, lte, lt] = m;
    return (list.split(",").includes(row.status) && row.next_attempt_at !== null && row.next_attempt_at <= lte) || (row.status === "sending" && row.locked_at !== null && row.locked_at < lt);
  };
  const db = { rows, from(table) {
    assert.strictEqual(table, "email_outbox");
    const st = { op: "select", filters: [], payload: null, opts: null, lim: 1e9, orderKey: null, sel: false };
    const run = () => {
      const hit = rows.filter((r) => st.filters.every((f) => f(r)));
      if (st.op === "upsert") {
        const made = [];
        for (const p of st.payload) {
          if (p.dedupe_key && rows.some((r) => r.dedupe_key === p.dedupe_key)) continue;
          const row = { id: "n" + n++, status: "pending", attempts: 0, next_attempt_at: new Date().toISOString(), locked_at: null, provider_id: null, last_error: null, ...p, text_body: p.text_body };
          rows.push(row); made.push(row);
        }
        return { data: made.map((r) => ({ id: r.id })), error: null };
      }
      if (st.op === "update") { hit.forEach((r) => Object.assign(r, st.payload)); return { data: hit.map((r) => ({ id: r.id })), error: null }; }
      const sorted = st.orderKey ? [...hit].sort((a, b) => String(a[st.orderKey]).localeCompare(String(b[st.orderKey]))) : hit;
      return { data: sorted.slice(0, st.lim).map((r) => ({ ...r })), error: null };
    };
    const b = {
      select() { st.sel = true; return b; }, upsert(p, o) { st.op = "upsert"; st.payload = p; st.opts = o; return b; }, update(p) { st.op = "update"; st.payload = p; return b; },
      lt(k, v) { st.filters.push((r) => r[k] < v); return b; }, eq(k, v) { st.filters.push((r) => r[k] === v); return b; }, in(k, v) { st.filters.push((r) => v.includes(r[k])); return b; },
      or(str) { st.filters.push((r) => orMatch(str, r)); return b; }, order(k) { st.orderKey = k; return b; }, limit(x) { st.lim = x; return b; },
      then(res, rej) { Promise.resolve().then(() => { try { res(run()); } catch (e) { rej && rej(e); } }); },
    };
    return b;
  } };
  return db;
}

test("email outbox: the same email is never queued twice, and every queued email can be tracked", async () => {
  const { queueEmails } = L("email-outbox");
  const db = fakeOutboxDb();
  const mk = (key) => ({ organizationId: "O", kind: "invitation", refId: "inv1", toEmail: "New@Person.com", subject: "s", html: "h", text: "t", dedupeKey: key });
  assert.strictEqual((await queueEmails(db, [mk("invite:1:1")])).length, 1);
  assert.strictEqual((await queueEmails(db, [mk("invite:1:1")])).length, 0, "same key is ignored");
  assert.strictEqual((await queueEmails(db, [mk(null), mk(null)])).length, 2, "emails with no key are all kept");
  assert.strictEqual(db.rows[0].to_email, "new@person.com");
  assert.deepStrictEqual(await queueEmails(db, []), []);
});
test("email outbox: failures are retried on a schedule (5 min, 30 min, 2 h, 6 h, 24 h), then stop, and a rejected address is not retried", async () => {
  const { deliverOutbox } = L("email-outbox");
  const db = fakeOutboxDb([{ to_email: "a@b.com" }]);
  let t = Date.parse("2026-12-10T10:00:00Z");
  const calls = [];
  let mode = "busy";
  const send = async (m) => { calls.push(m.idempotencyKey); return mode === "busy" ? { ok: false, retryable: true, error: "busy" } : mode === "ok" ? { ok: true, id: "re_9" } : { ok: false, retryable: false, error: "bad address" }; };
  const deps = { send, now: () => t, configured: true };
  const waits = [5, 30, 120, 360, 1440];
  for (let i = 0; i < 4; i++) {
    const r = await deliverOutbox(db, {}, deps);
    assert.strictEqual(r.willRetry, 1, `attempt ${i + 1} will be retried`);
    assert.strictEqual(db.rows[0].attempts, i + 1);
    assert.strictEqual(Date.parse(db.rows[0].next_attempt_at) - t, waits[i] * 60_000);
    assert.strictEqual((await deliverOutbox(db, {}, deps)).sent + (await deliverOutbox(db, {}, deps)).failed, 0, "nothing is due before its time");
    t += waits[i] * 60_000 + 1000;
  }
  mode = "ok";
  const final = await deliverOutbox(db, {}, deps);
  assert.deepStrictEqual([final.sent, db.rows[0].status, db.rows[0].provider_id, db.rows[0].attempts, db.rows[0].next_attempt_at], [1, "sent", "re_9", 5, null]);
  assert.ok(calls.every((c) => c === "r0"), "the same idempotency key every time, so the provider never sends two");

  // gives up after five tries
  const db2 = fakeOutboxDb([{}]);
  mode = "busy";
  let t2 = Date.parse("2026-12-10T10:00:00Z");
  for (let i = 0; i < 6; i++) { await deliverOutbox(db2, {}, { send, now: () => t2, configured: true }); t2 += 25 * 3600_000; }
  assert.deepStrictEqual([db2.rows[0].status, db2.rows[0].attempts, db2.rows[0].next_attempt_at], ["failed", 5, null]);

  // a rejected address is not retried
  const db3 = fakeOutboxDb([{}]);
  mode = "rejected";
  const r3 = await deliverOutbox(db3, {}, { send, now: () => t, configured: true });
  assert.deepStrictEqual([r3.failed, r3.willRetry, db3.rows[0].next_attempt_at, db3.rows[0].last_error], [1, 0, null, "bad address"]);
  assert.strictEqual((await deliverOutbox(db3, {}, { send, now: () => t + 9e9, configured: true })).failed, 0);
});
test("email outbox: when email isn't set up nothing is attempted and everything keeps waiting", async () => {
  const { deliverOutbox } = L("email-outbox");
  const db = fakeOutboxDb([{}, {}]);
  let sends = 0;
  const r = await deliverOutbox(db, {}, { configured: false, send: async () => { sends++; return { ok: true, id: "x" }; } });
  assert.deepStrictEqual([r.notConfigured, sends, db.rows.map((x) => x.status)], [true, 0, ["pending", "pending"]]);
  const r2 = await deliverOutbox(db, {}, { configured: true, send: async () => { sends++; return { ok: true, id: "x" }; } });
  assert.deepStrictEqual([r2.sent, sends, db.rows.map((x) => x.status)], [2, 2, ["sent", "sent"]]);
});
test("email outbox: two senders running at once never send the same email twice, and stuck emails are recovered", async () => {
  const { deliverOutbox } = L("email-outbox");
  const db = fakeOutboxDb(Array.from({ length: 40 }, () => ({})));
  const sent = [];
  const send = async (m) => { await new Promise((r) => setTimeout(r, 1)); sent.push(m.idempotencyKey); return { ok: true, id: "p" + sent.length }; };
  const deps = { send, configured: true };
  const [a, b] = await Promise.all([deliverOutbox(db, { limit: 100 }, deps), deliverOutbox(db, { limit: 100 }, deps)]);
  assert.strictEqual(sent.length, 40, "each email sent exactly once");
  assert.strictEqual(new Set(sent).size, 40);
  assert.strictEqual(a.sent + b.sent, 40);

  const now = Date.parse("2026-12-10T10:00:00Z");
  const db2 = fakeOutboxDb([{ status: "sending", locked_at: new Date(now - 15 * 60_000).toISOString() }, { status: "sending", locked_at: new Date(now - 2 * 60_000).toISOString() }]);
  const r = await deliverOutbox(db2, {}, { send: async () => ({ ok: true, id: "z" }), now: () => now, configured: true });
  assert.deepStrictEqual([r.sent, db2.rows[0].status, db2.rows[1].status], [1, "sent", "sending"], "only the stuck one is recovered");
  const r2 = await deliverOutbox(db2, {}, { send: async () => ({ ok: true, id: "z" }), now: () => now, configured: true, });
  assert.strictEqual(r2.sent, 0);
});
test("email outbox: sending by id only touches the named, unsent emails, and a deadline stops new sends", async () => {
  const { deliverOutbox } = L("email-outbox");
  const db = fakeOutboxDb([{ status: "pending" }, { status: "sent" }, { status: "bounced" }, { status: "failed", next_attempt_at: null }, { status: "pending" }]);
  const r = await deliverOutbox(db, { ids: ["r0", "r1", "r2", "r3"] }, { send: async () => ({ ok: true, id: "q" }), configured: true });
  assert.deepStrictEqual([r.sent, db.rows.map((x) => x.status)], [2, ["sent", "sent", "bounced", "sent", "pending"]]);
  const db2 = fakeOutboxDb([{}, {}]);
  const late = await deliverOutbox(db2, { deadlineAt: 1 }, { send: async () => ({ ok: true, id: "q" }), configured: true, now: () => 2_000_000_000_000 });
  assert.strictEqual(late.sent, 0);
});

test("notifications: everyone is emailed unless they switched that kind off; the actor never is; nothing is queued when email is off", async () => {
  const { notify } = L("notifications");
  const queued = [];
  global.__outbox = { queue: async (_a, rows) => { queued.push(...rows); return rows.map((_, i) => "id" + i); }, schedule: () => {} };
  const roster = [{ user_id: "u1", email: "one@x.com" }, { user_id: "u2", email: "two@x.com" }, { user_id: "u3", email: "three@x.com" }, { user_id: "actor", email: "actor@x.com" }];
  const make = ({ prefs, prefError, newly } = {}) => ({
    from(table) {
      const b = { select() { return b; }, upsert() { return b; }, in() { return b; }, then(res) { Promise.resolve().then(() => res(table === "notifications" ? { data: (newly ?? ["u1", "u2", "u3"]).map((u) => ({ user_id: u })), error: null } : { data: prefError && !b.retry ? null : prefs ?? [], error: prefError && !b.retry ? { message: "column email_system does not exist" } : null })); } };
      if (table === "notification_preferences") b.select = (cols) => { b.retry = !String(cols).includes("email_system"); return b; };
      return b;
    },
    rpc: async () => ({ data: roster }),
  });
  const input = { organizationId: "O", organizationName: "Acme", actorId: "actor", recipientIds: ["u1", "u2", "u3", "actor"], type: "reminder", title: "T", body: "B", linkPath: "/reminders", dedupeKey: "k1" };
  await withEnv({ RESEND_API_KEY: "key" }, async () => {
    await notify(make({ prefs: [{ user_id: "u2", email_reminders: false }] }), input);
    assert.deepStrictEqual(queued.map((q) => q.toEmail).sort(), ["one@x.com", "three@x.com"], "u2 opted out, actor excluded");
    assert.strictEqual(queued[0].dedupeKey, "n:k1:" + queued[0].toUserId);
    assert.ok(queued[0].html.includes("https://app.test/reminders"));
    queued.length = 0;
    await notify(make({ prefs: [{ user_id: "u1", email_system: false, email_reminders: false }] }), { ...input, type: "system" });
    assert.deepStrictEqual(queued.map((q) => q.toUserId).sort(), ["u2", "u3"], "system messages follow their own switch");
    queued.length = 0;
    await notify(make({ prefs: [{ user_id: "u3", email_reminders: false }], prefError: true }), input);
    assert.deepStrictEqual(queued.map((q) => q.toUserId).sort(), ["u1", "u2"], "older preferences still apply if the newest column is missing");
    queued.length = 0;
    await notify(make({ newly: [] }), input);
    assert.strictEqual(queued.length, 0, "already notified: no repeat email");
    await notify(make(), { ...input, dedupeKey: undefined, type: "assigned" });
    assert.strictEqual(queued.length, 3);
    assert.strictEqual(queued[0].dedupeKey, null);
  });
  queued.length = 0;
  await withEnv({ RESEND_API_KEY: undefined }, async () => { await notify(make(), input); });
  assert.strictEqual(queued.length, 0, "no email is queued while email isn't set up");
});


// ═══ Inventory costing ═══
const U = (n) => BigInt(Math.round(n * 10000)); // quantity or unit cost to 1/10,000
const C = (n) => BigInt(Math.round(n * 100)); // money to cents
test("inventory: weighted-average cost works as an accountant would do it by hand", () => {
  const { applyMovement, averageCost, planMovements } = L("inventory");
  let s = { qty: 0n, value: 0n };
  let a = applyMovement(s, { kind: "receipt", qty: U(10), unitCost: U(5) }); s = a.after;
  assert.deepStrictEqual([a.totalCents, s.qty, s.value], [C(50), U(10), C(50)]);
  a = applyMovement(s, { kind: "receipt", qty: U(10), unitCost: U(7) }); s = a.after;
  assert.deepStrictEqual([s.qty, s.value, averageCost(s)], [U(20), C(120), U(6)], "20 units worth 120.00: average 6.00");
  a = applyMovement(s, { kind: "issue", qty: U(5) }); s = a.after;
  assert.deepStrictEqual([a.totalCents, a.unitCost, s.qty, s.value], [C(30), U(6), U(15), C(90)]);
  assert.strictEqual(applyMovement({ qty: 0n, value: 0n }, { kind: "receipt", qty: U(2.5), unitCost: U(12.3456) }).totalCents, C(30.86), "2.5 x 12.3456 = 30.864");
  const t = applyMovement({ qty: 0n, value: 0n }, { kind: "receipt", qty: U(3), unitCost: U(3.33) }).after;
  const two = applyMovement(t, { kind: "issue", qty: U(2) });
  assert.strictEqual(two.totalCents, C(6.66));
  assert.strictEqual(applyMovement(two.after, { kind: "issue", qty: U(1) }).totalCents, C(3.33));
  assert.deepStrictEqual(applyMovement(two.after, { kind: "issue", qty: U(1) }).after, { qty: 0n, value: 0n });
  assert.strictEqual(applyMovement({ qty: U(10), value: C(60) }, { kind: "adjustment_in", qty: U(2) }).totalCents, C(12));
  assert.strictEqual(applyMovement({ qty: 0n, value: 0n }, { kind: "adjustment_in", qty: U(2), unitCost: U(4) }).totalCents, C(8));
  const plan = planMovements({ qty: 0n, value: 0n }, [{ kind: "receipt", qty: U(2), unitCost: U(1) }, { kind: "issue", qty: U(5) }]);
  assert.deepStrictEqual([plan.error.index, /Not enough stock/.test(plan.error.message), plan.applied.length], [2, true, 1]);
  assert.ok(planMovements({ qty: 0n, value: 0n }, [{ kind: "issue", qty: 0n }]).error, "zero quantity is refused");
});
test("inventory: for any history, cost issued + value still on hand equals cost received, to the cent (20,000 random movements)", () => {
  const { applyMovement } = L("inventory");
  let seed = 31337; const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
  for (let run = 0; run < 40; run++) {
    let s = { qty: 0n, value: 0n }; let received = 0n; let issued = 0n;
    for (let i = 0; i < 500; i++) {
      const r = rnd();
      if (r < 0.45 || s.qty === 0n) {
        const m = applyMovement(s, { kind: rnd() < 0.1 ? "opening" : "receipt", qty: BigInt(1 + Math.floor(rnd() * 500000)), unitCost: BigInt(Math.floor(rnd() * 900000)) });
        received += m.totalCents; s = m.after;
      } else if (r < 0.9) {
        const q = rnd() < 0.15 ? s.qty : BigInt(1 + Math.floor(rnd() * Number(s.qty)));
        const m = applyMovement(s, { kind: rnd() < 0.2 ? "adjustment_out" : "issue", qty: q }); issued += m.totalCents; s = m.after;
      } else {
        const m = applyMovement(s, { kind: "adjustment_in", qty: BigInt(1 + Math.floor(rnd() * 20000)), unitCost: 12345n }); received += m.totalCents; s = m.after;
      }
      assert.ok(s.qty >= 0n && s.value >= 0n, "stock and value never go negative");
      if (s.qty === 0n) assert.strictEqual(s.value, 0n, "no value is left on an empty shelf");
    }
    assert.strictEqual(issued + s.value, received, `run ${run}: the books must balance`);
  }
});
test("inventory: a long history is worked out fast (200,000 movements)", () => {
  const { applyMovement } = L("inventory");
  const t0 = Date.now();
  let s = { qty: 0n, value: 0n };
  for (let i = 0; i < 200000; i++) s = applyMovement(s, i % 3 === 2 && s.qty > 20000n ? { kind: "issue", qty: 10000n } : { kind: "receipt", qty: 20000n, unitCost: BigInt(50000 + (i % 977)) }).after;
  assert.ok(Date.now() - t0 < 3000);
  assert.ok(s.qty > 0n);
});
test("inventory: the average cost shown on screen rounds to the nearest cent, not down", () => {
  const { averageCostCents } = L("inventory");
  assert.strictEqual(averageCostCents({ qty: U(30), value: C(200) }), 667n, "200.00 over 30 units is 6.6667 each: 6.67, not 6.66");
  assert.strictEqual(averageCostCents({ qty: U(3), value: C(10) }), 333n);
  assert.strictEqual(averageCostCents({ qty: 0n, value: 0n }), 0n);
  assert.strictEqual(averageCostCents({ qty: U(20), value: C(120) }), 600n);
});
test("inventory: quantities and costs are read strictly and shown plainly", () => {
  const { parseDecimal, formatQty, centsToDecimal, unitsToDecimal, decimalToCents, decimalToUnits } = L("inventory");
  assert.strictEqual(parseDecimal("12.5"), 125000n);
  assert.strictEqual(parseDecimal("1,234"), 12340000n);
  assert.strictEqual(parseDecimal("0.0001"), 1n);
  for (const bad of ["", "abc", "-1", "1.23456", "1e3", "1.", ".5", "  "]) assert.strictEqual(parseDecimal(bad), null, `refuse ${JSON.stringify(bad)}`);
  assert.deepStrictEqual([formatQty(125000n), formatQty(10000n), formatQty(1n), formatQty(0n)], ["12.5", "1", "0.0001", "0"]);
  assert.deepStrictEqual([centsToDecimal(1234n), centsToDecimal(5n), unitsToDecimal(123456n), unitsToDecimal(5n)], ["12.34", "0.05", "12.3456", "0.0005"]);
  assert.deepStrictEqual([decimalToCents("12.34"), decimalToCents("0.5"), decimalToCents(7), decimalToUnits("12.3456"), decimalToUnits(3)], [1234n, 50n, 700n, 123456n, 30000n]);
});
test("inventory: the month's journal entry balances, uses the right accounts, and names anything missing", () => {
  const { buildInventoryJournal } = L("inventory");
  const accounts = { inventory_asset: "INV", cogs: "COGS", stock_adjustments: "ADJ", purchases_clearing: "AP" };
  const j = buildInventoryJournal({ issueCents: 123456n, adjustmentOutCents: 5000n, adjustmentInCents: 1250n, receiptCents: 999999n }, accounts);
  assert.deepStrictEqual(j.problems, []);
  const sum = (k) => j.lines.reduce((n, l) => n + Math.round(l[k] * 100), 0);
  assert.strictEqual(sum("debit"), sum("credit"));
  assert.deepStrictEqual(j.lines.filter((l) => l.accountId === "COGS").map((l) => l.debit), [1234.56]);
  assert.deepStrictEqual(j.lines.filter((l) => l.accountId === "AP").map((l) => l.credit), [9999.99]);
  assert.strictEqual(buildInventoryJournal({ issueCents: 0n, adjustmentOutCents: 0n, adjustmentInCents: 0n, receiptCents: 0n }, {}).lines.length, 0, "nothing to post, nothing needed");
  const missing = buildInventoryJournal({ issueCents: 100n, adjustmentOutCents: 0n, adjustmentInCents: 0n, receiptCents: 0n }, { inventory_asset: "INV" });
  assert.ok(missing.problems.some((p) => /Cost of goods sold/.test(p)) && missing.lines.length === 0);
});


test("inventory import: items and opening stock are read strictly, and each problem names its line", () => {
  const { parseItemsCsv } = L("inventory-import");
  const ok = parseItemsCsv("SKU,Name,Unit,Reorder point,Opening quantity,Unit cost\nab 1, Blue pen ,box,10,100,2.5\nAB-2,Notebook,,0,,\n\nxy9,Stapler,pcs,5,0,\n");
  assert.deepStrictEqual(ok.problems, []);
  assert.deepStrictEqual(ok.rows.map((r) => [r.sku, r.name, r.unit, r.reorderPoint, r.openingQty, r.openingUnitCost, r.row]), [["AB 1", "Blue pen", "box", 100000n, 1000000n, 25000n, 2], ["AB-2", "Notebook", "pcs", 0n, null, null, 3], ["XY9", "Stapler", "pcs", 50000n, null, null, 5]]);
  const bad = parseItemsCsv("sku;name;qty;cost\nA1;One;5;\nA2;Two;x;1\nA1;Again;1;1\n;NoSku;1;1\nA3;;1;1\nA4;Four;1;1.23456\nA5;Five;2;3");
  assert.deepStrictEqual(bad.problems.map((p) => p.row), [2, 3, 4, 5, 6, 7]);
  assert.match(bad.problems[0].message, /needs a unit cost/);
  assert.match(bad.problems[2].message, /appears twice \(also on line 2\)/);
  assert.deepStrictEqual(bad.rows.map((r) => r.sku), ["A5"]);
  assert.match(parseItemsCsv("foo,bar\n1,2").problems[0].message, /“SKU” and “Name”/);
  assert.match(parseItemsCsv("").problems[0].message, /empty/);
  const big = "sku,name\n" + Array.from({ length: 5001 }, (_, i) => `S${i},N${i}`).join("\n");
  assert.match(parseItemsCsv(big).problems[0].message, /at most 5,000/);
});
test("inventory import: movements accept the common words for each type, read dates by the whole column, and check costs", () => {
  const { parseMovementsCsv } = L("inventory-import");
  const text = "SKU,Date,Type,Quantity,Unit cost,Reference\nab1,25/04/2026,Received,10,5.5,PO-1\nab1,26/04/2026,Sold,3,,INV-9\nab1,27/04/2026,Damaged,1,,\nab1,28/04/2026,adjustment in,2,6,\nab1,29/04/2026,Received,1,,\nab1,30/04/2026,Gift,1,,\nab1,31/04/2026x,Sold,1,,\nab1,01/05/2026,Sold,0,,";
  const r = parseMovementsCsv(text);
  assert.deepStrictEqual(r.rows.map((x) => [x.kind, x.date, x.qty, x.unitCost, x.reference]), [["receipt", "2026-04-25", 100000n, 55000n, "PO-1"], ["issue", "2026-04-26", 30000n, null, "INV-9"], ["adjustment_out", "2026-04-27", 10000n, null, null], ["adjustment_in", "2026-04-28", 20000n, 60000n, null]]);
  assert.deepStrictEqual(r.problems.map((p) => p.row), [6, 7, 8, 9]);
  assert.match(r.problems[0].message, /needs a unit cost/);
  assert.match(r.problems[1].message, /isn't one of/);
  assert.match(r.problems[2].message, /isn't a date/);
  assert.match(r.problems[3].message, /above zero/);
  assert.strictEqual(parseMovementsCsv("SKU,Date,Type,Quantity\nA,2026-01-05,in,2,\n").problems[0].message.includes("unit cost"), true);
  assert.match(parseMovementsCsv("a,b\n1,2").problems[0].message, /“SKU”, “Date”, “Type” and “Quantity”/);
});

// ═══ The daily job at scale ═══
function makeDb(seed) {
  const t = { recurring_templates: [], recurring_runs: [], journal_entries: [], journal_entry_lines: [], accounts: [], organizations: [], organization_members: [], ...seed };
  const byId = {}; const runKey = new Set(); let n = 1; const id = () => "id" + n++;
  const idx = (table) => byId[table] ?? (byId[table] = new Map(t[table].map((r) => [r.id, r])));
  const stats = { queries: 0, clock: 0 };
  function from(table) {
    stats.queries++; stats.clock++;
    const st = { op: "select", filters: [], payload: null, one: false, opts: null, orders: [], range: null };
    const match = (r) => st.filters.every(([k, op, v]) => (op === "eq" ? r[k] === v : op === "lte" ? r[k] <= v : op === "in" ? v.includes(r[k]) : op === "notnull" ? r[k] != null : true));
    const run = () => {
      const rows = t[table];
      const idEq = st.filters.find((f) => f[0] === "id" && f[1] === "eq");
      if (st.op === "select") {
        let o = idEq ? [idx(table).get(idEq[2])].filter(Boolean).filter(match) : rows.filter(match);
        for (const [k, asc] of [...st.orders].reverse()) o = [...o].sort((a, b) => (a[k] < b[k] ? -1 : a[k] > b[k] ? 1 : 0) * (asc ? 1 : -1));
        if (st.range) o = o.slice(st.range[0], st.range[1] + 1);
        return st.one ? { data: o[0] ?? null, error: null } : { data: o, error: null };
      }
      if (st.op === "insert") {
        const list = Array.isArray(st.payload) ? st.payload : [st.payload]; const made = [];
        for (const p of list) {
          const row = { id: id(), ...p };
          if (table === "recurring_runs") { const k = row.template_id + "|" + row.run_date; if (runKey.has(k)) return { data: null, error: { code: "23505", message: "duplicate key" } }; runKey.add(k); }
          rows.push(row); idx(table).set(row.id, row); made.push(row);
        }
        return { data: st.one ? made[0] : made, error: null };
      }
      if (st.op === "upsert") {
        const p = st.payload;
        if (table === "recurring_runs") { const ex = rows.find((r) => r.template_id === p.template_id && r.run_date === p.run_date); if (ex) Object.assign(ex, p); else { runKey.add(p.template_id + "|" + p.run_date); const row = { id: id(), ...p }; rows.push(row); idx(table).set(row.id, row); } }
        return { data: [p], error: null };
      }
      if (st.op === "update") { const hit = idEq ? [idx(table).get(idEq[2])].filter(Boolean) : rows.filter(match); hit.forEach((r) => Object.assign(r, st.payload)); return { data: hit, error: null }; }
      if (st.op === "delete") {
        if (idEq) { const row = idx(table).get(idEq[2]); if (row) { idx(table).delete(row.id); const i = rows.indexOf(row); if (i >= 0) rows.splice(i, 1); if (table === "recurring_runs") runKey.delete(row.template_id + "|" + row.run_date); } return { data: null, error: null }; }
        t[table] = rows.filter((r) => !match(r)); return { data: null, error: null };
      }
    };
    const b = {
      select() { return b; }, insert(p) { st.op = "insert"; st.payload = p; return b; }, upsert(p, o) { st.op = "upsert"; st.payload = p; st.opts = o; return b; },
      update(p) { st.op = "update"; st.payload = p; return b; }, delete() { st.op = "delete"; return b; },
      eq(k, v) { st.filters.push([k, "eq", v]); return b; }, lte(k, v) { st.filters.push([k, "lte", v]); return b; }, in(k, v) { st.filters.push([k, "in", v]); return b; }, not(k) { st.filters.push([k, "notnull"]); return b; },
      order(k, o) { st.orders.push([k, o?.ascending !== false]); return b; }, range(a, c) { st.range = [a, c]; return b; }, single() { st.one = true; return b; }, maybeSingle() { st.one = true; return b; },
      then(res, rej) { Promise.resolve().then(() => { try { res(run()); } catch (e) { rej && rej(e); } }); },
    };
    return b;
  }
  return { t, from, stats };
}
function seedBig(nTemplates, nOrgs) {
  const accounts = [], organizations = [], organization_members = [], recurring_templates = [];
  for (let o = 0; o < nOrgs; o++) {
    organizations.push({ id: "O" + o, name: "Org " + o });
    organization_members.push({ id: "M" + o, organization_id: "O" + o, user_id: "U" + o, role: "owner", joined_at: "x" });
    accounts.push({ id: "A" + o + "x", name: "Expense", entity_id: "E" + o, archived_at: null }, { id: "A" + o + "y", name: "Bank", entity_id: "E" + o, archived_at: null });
  }
  for (let i = 0; i < nTemplates; i++) {
    const o = i % nOrgs;
    recurring_templates.push({ id: "T" + i, organization_id: "O" + o, entity_id: "E" + o, name: "Rent " + i, description: "d", frequency: "monthly", interval_count: 1, day_of_month: 1, weekday: null, start_date: "2026-11-01", end_date: null,
      next_run_date: "2026-11-01", lead_days: 0, status: "active", created_by: "U" + o, lines: [{ accountId: "A" + o + "x", debit: 100, credit: 0 }, { accountId: "A" + o + "y", debit: 0, credit: 100 }] });
  }
  return { accounts, organizations, organization_members, recurring_templates };
}
const run = (db, opts) => L("recurring-engine").runDueTemplates(db, { today: "2026-11-12", ...opts });

test("daily job: 2,000 due templates across 400 organizations use a small, constant number of database calls each, and a repeat run does nothing", async () => {
  const db = makeDb(seedBig(2000, 400));
  const r = await run(db, {});
  assert.strictEqual(r.created, 2000);
  assert.strictEqual(db.t.journal_entries.length, 2000);
  assert.ok(db.stats.queries / 2000 < 14, `too many calls per template: ${db.stats.queries / 2000}`);
  const before = db.t.journal_entries.length;
  assert.strictEqual((await run(db, {})).created, 0);
  assert.strictEqual(db.t.journal_entries.length, before);
});
test("daily job: a run cut off by its time budget leaves the rest due, and the next run finishes with no duplicates", async () => {
  const db = makeDb(seedBig(2000, 400));
  const realNow = Date.now; Date.now = () => db.stats.clock;
  let r1; try { r1 = await run(db, { deadlineAt: 3000 }); } finally { Date.now = realNow; }
  assert.ok(r1.timedOut && r1.created > 0 && r1.deferred > 0);
  assert.strictEqual(r1.created + r1.deferred, 2000);
  await run(db, {});
  assert.strictEqual(db.t.journal_entries.length, 2000);
});
test("daily job: two runs at the same moment never prepare the same draft twice", async () => {
  const db = makeDb(seedBig(1500, 150));
  await Promise.all([run(db, {}), run(db, {})]);
  assert.strictEqual(db.t.journal_entries.length, 1500);
  const keys = new Set(db.t.recurring_runs.map((x) => x.template_id + "|" + x.run_date));
  assert.strictEqual(keys.size, db.t.recurring_runs.length);
  assert.strictEqual(db.t.journal_entries.filter((e) => !db.t.recurring_runs.some((x) => x.entry_id === e.id)).length, 0);
});
test("daily job: one organization's problem never holds up the others, and a later retry succeeds", async () => {
  const db = makeDb(seedBig(1000, 100));
  for (let o = 0; o < 100; o += 7) db.t.accounts.find((x) => x.id === "A" + o + "x").archived_at = "2026-01-01";
  const bad = Math.ceil(100 / 7) * 10;
  const r = await run(db, {});
  assert.strictEqual(r.failed, bad);
  assert.strictEqual(r.created, 1000 - bad);
  db.t.accounts.forEach((x) => (x.archived_at = null));
  const fixed = await run(db, { today: "2026-11-13" });
  assert.strictEqual(fixed.created, bad);
  assert.strictEqual(db.t.journal_entries.length, 1000);
});
test("daily job: catching up after a long gap is capped per run, and never touches paused templates", async () => {
  const db = makeDb(seedBig(1, 1));
  Object.assign(db.t.recurring_templates[0], { start_date: "2020-01-01", next_run_date: "2020-01-01" });
  const r = await run(db, { maxPerTemplate: 12 });
  assert.strictEqual(r.created, 12);
  const db2 = makeDb(seedBig(5, 1)); db2.t.recurring_templates.forEach((t) => (t.status = "paused"));
  assert.strictEqual((await run(db2, {})).created, 0);
});
test("housekeeping: old read notifications and old job-log rows are removed in batches; unread and recent ones stay", async () => {
  const { pruneOldRows } = L("cron/maintenance");
  const day = 86400000, now = Date.now();
  const tables = { notifications: [], job_runs: [] };
  for (let i = 0; i < 2300; i++) tables.notifications.push({ id: "n" + i, read_at: i % 2 ? "x" : null, created_at: new Date(now - (i % 3 === 0 ? 200 : 10) * day).toISOString() });
  for (let i = 0; i < 50; i++) tables.job_runs.push({ id: "j" + i, ran_at: new Date(now - (i < 20 ? 400 : 5) * day).toISOString() });
  const expected = tables.notifications.filter((n) => n.read_at && n.created_at < new Date(now - 90 * day).toISOString()).length;
  const admin = { from: (t) => { const st = { f: [], op: "select", lim: 1e9, ids: null }; const b = {
    select() { return b; }, not(k) { st.f.push((r) => r[k] != null); return b; }, lt(k, v) { st.f.push((r) => r[k] < v); return b; }, limit(n) { st.lim = n; return b; },
    delete() { st.op = "delete"; return b; }, in(k, v) { st.ids = new Set(v); return b; },
    then(res) { Promise.resolve().then(() => { if (st.op === "select") res({ data: tables[t].filter((r) => st.f.every((f) => f(r))).slice(0, st.lim), error: null }); else { tables[t] = tables[t].filter((r) => !st.ids.has(r.id)); res({ error: null }); } }); } }; return b; } };
  const r = await pruneOldRows(admin, Date.now() + 10000);
  assert.strictEqual(r.notifications, expected);
  assert.strictEqual(r.jobRuns, 20);
  assert.strictEqual(tables.notifications.filter((n) => !n.read_at).length, 1150);
});

// ── run them ──
(async () => {
  let failed = 0;
  for (const [name, fn] of tests) {
    const t0 = Date.now();
    try { await fn(); console.log(`  PASS  ${name} (${Date.now() - t0} ms)`); }
    catch (e) { failed++; console.log(`  FAIL  ${name}\n        ${String(e.message).replace(/\n+/g, " | ").slice(0, 500)}`); }
  }
  console.log(`\n${tests.length - failed} of ${tests.length} passed${failed ? `, ${failed} FAILED` : ""}.`);
  process.exit(failed ? 1 : 0);
})();
