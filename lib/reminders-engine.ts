import { fetchAll } from "@/lib/fetch-all";
import { adminEmailResolver, notify } from "@/lib/notifications";
import { budgetLevel, daysBetween, describeTotals, monthStart, weekKey } from "@/lib/reminders";
import { formatCurrency } from "@/lib/utils";
import { nextVatDue } from "@/lib/vat";

export interface RemindersOptions {
  today: string;
  /** Stop starting new work after this moment (epoch ms). */
  deadlineAt?: number;
  concurrency?: number;
}

export interface RemindersResult {
  /** Reminders worked out today, before skipping the ones already sent. */
  candidates: number;
  sent: number;
  skippedAlreadySent: number;
  byKind: Record<string, number>;
  timedOut: boolean;
  durationMs: number;
  problems: string[];
}

interface Candidate {
  kind: "invoices" | "bills" | "budget" | "vat" | "tasks";
  organizationId: string;
  /** Specific people, or null for the organization's finance team (owners, controllers, accountants). */
  userIds: string[] | null;
  title: string;
  body: string;
  linkPath: string;
  dedupeKey: string;
}

const CHUNK = 100;
const inChunks = <T,>(items: T[], size: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};
const plural = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const fmtDate = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const monthName = (iso: string) => new Date(`${iso.slice(0, 7)}-15T12:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });

interface Flags {
  budgets: boolean;
  vat: boolean;
  tasks: boolean;
}
const DEFAULT_FLAGS: Flags = { budgets: true, vat: true, tasks: true };

/**
 * Works out which reminders are due today and sends the ones not sent before.
 *
 * Built to stay quick and cheap however many organizations there are:
 *  - the questions "which invoices are overdue?" and "which budgets are over?" are each answered for every
 *    organization at once by one set-based database function, not by looking at organizations one by one;
 *  - a reminder carries a key (for example "this organization, this week") and ones already sent are found with a
 *    few batched lookups, so a daily run only does real work for what is new;
 *  - sending is a few at a time and stops at the deadline, leaving the rest for the next run.
 */
export async function runReminders(admin: any, opts: RemindersOptions): Promise<RemindersResult> {
  const started = Date.now();
  const result: RemindersResult = { candidates: 0, sent: 0, skippedAlreadySent: 0, byKind: {}, timedOut: false, durationMs: 0, problems: [] };
  const concurrency = Math.max(1, opts.concurrency ?? 5);
  const overDeadline = () => opts.deadlineAt !== undefined && Date.now() >= opts.deadlineAt;
  const today = opts.today;
  const week = weekKey(today);
  const month = monthStart(today);
  const candidates: Candidate[] = [];

  const guard = async (label: string, work: () => Promise<void>) => {
    try {
      await work();
    } catch (err) {
      result.problems.push(`${label}: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  // Per-organization settings are looked up once, for the organizations that have something to say.
  const flagsCache = new Map<string, Flags>();
  const loadFlags = async (orgIds: string[]) => {
    const need = [...new Set(orgIds)].filter((id) => !flagsCache.has(id));
    for (const part of inChunks(need, CHUNK)) {
      const { data } = await admin.from("reminder_settings").select("organization_id, budgets, vat, tasks").in("organization_id", part);
      for (const row of (data ?? []) as any[]) flagsCache.set(row.organization_id, { budgets: row.budgets !== false, vat: row.vat !== false, tasks: row.tasks !== false });
      for (const id of part) if (!flagsCache.has(id)) flagsCache.set(id, DEFAULT_FLAGS);
    }
  };
  const flags = (orgId: string) => flagsCache.get(orgId) ?? DEFAULT_FLAGS;

  // 1. Overdue invoices and bills due soon: one question for everyone.
  await guard("invoices and bills", async () => {
    const { data, error } = await admin.rpc("document_reminders", { p_today: today });
    if (error) throw new Error(error.message);
    type Group = { n: number; totals: Map<string, number>; oldest: string };
    const orgs = new Map<string, { invoices?: Group; bills?: Group }>();
    for (const r of (data ?? []) as { organization_id: string; kind: "invoice" | "bill"; currency: string; n: number | string; total: number | string; oldest: string }[]) {
      const entry = orgs.get(r.organization_id) ?? {};
      const key = r.kind === "invoice" ? "invoices" : "bills";
      const g = entry[key] ?? { n: 0, totals: new Map<string, number>(), oldest: r.oldest };
      g.n += Number(r.n);
      g.totals.set(r.currency, (g.totals.get(r.currency) ?? 0) + Number(r.total));
      if (r.oldest < g.oldest) g.oldest = r.oldest;
      entry[key] = g;
      orgs.set(r.organization_id, entry);
    }
    for (const [organizationId, e] of orgs) {
      if (e.invoices) {
        const days = daysBetween(e.invoices.oldest, today);
        candidates.push({
          kind: "invoices",
          organizationId,
          userIds: null,
          title: `${plural(e.invoices.n, "invoice is", "invoices are")} overdue`,
          body: `${describeTotals(e.invoices.totals, formatCurrency)} is owed to you. The oldest was due ${fmtDate(e.invoices.oldest)} (${plural(days, "day", "days")} ago).`,
          linkPath: "/reminders",
          dedupeKey: `inv-overdue:${organizationId}:${week}`,
        });
      }
      if (e.bills) {
        candidates.push({
          kind: "bills",
          organizationId,
          userIds: null,
          title: `${plural(e.bills.n, "bill is", "bills are")} due soon or overdue`,
          body: `${describeTotals(e.bills.totals, formatCurrency)} to pay. The earliest is due ${fmtDate(e.bills.oldest)}.`,
          linkPath: "/reminders",
          dedupeKey: `bills-due:${organizationId}:${week}`,
        });
      }
    }
  });

  // 2. Budgets that have reached their warning level or their limit this month.
  await guard("budgets", async () => {
    const { data, error } = await admin.rpc("budget_status", { p_month: month });
    if (error) throw new Error(error.message);
    const hits = ((data ?? []) as any[])
      .map((b) => ({ ...b, spent: Number(b.spent), amount: Number(b.amount), level: budgetLevel(Number(b.spent), Number(b.amount), Number(b.alert_percent)) }))
      .filter((b) => b.level);
    if (hits.length === 0) return;
    await loadFlags(hits.map((b) => b.organization_id));
    const wanted = hits.filter((b) => flags(b.organization_id).budgets);
    const names = new Map<string, string>();
    for (const part of inChunks([...new Set(wanted.map((b) => b.account_id as string))], CHUNK)) {
      const { data: accounts } = await admin.from("accounts").select("id, name").in("id", part);
      for (const a of (accounts ?? []) as any[]) names.set(a.id, a.name);
    }
    for (const b of wanted) {
      const name = names.get(b.account_id) ?? "An account";
      const pct = Math.round((b.spent / b.amount) * 100);
      candidates.push({
        kind: "budget",
        organizationId: b.organization_id,
        userIds: null,
        title: b.level === "over" ? `${name} is over its ${monthName(month)} budget` : `${name} has used ${pct}% of its ${monthName(month)} budget`,
        body: `${b.spent.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} spent of ${b.amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}.`,
        linkPath: `/reminders/budgets?month=${month.slice(0, 7)}&entity=${b.entity_id}`,
        dedupeKey: `budget:${b.budget_id}:${month.slice(0, 7)}:${b.level}`,
      });
    }
  });

  // 3. VAT returns due within a week, for entities registered for VAT.
  await guard("VAT", async () => {
    const due = nextVatDue(new Date(`${today}T12:00:00Z`));
    if (daysBetween(today, due.dueDate) > 7) return;
    const entities = await fetchAll<{ id: string; name: string; organization_id: string }>((from, to) =>
      admin.from("entities").select("id, name, organization_id").eq("vat_registered", true).is("archived_at", null).order("id").range(from, to)
    );
    if (entities.length === 0) return;
    await loadFlags(entities.map((e) => e.organization_id));
    for (const e of entities.filter((x) => flags(x.organization_id).vat)) {
      candidates.push({
        kind: "vat",
        organizationId: e.organization_id,
        userIds: null,
        title: `VAT return for ${e.name} is due ${fmtDate(due.dueDate)}`,
        body: `The return and payment for ${monthName(due.period)} are due in ${plural(daysBetween(today, due.dueDate), "day", "days")}.`,
        linkPath: `/reports/vat?entity=${e.id}&period=${due.period}`,
        dedupeKey: `vat:${e.id}:${due.period}`,
      });
    }
  });

  // 4. Exceptions and close tasks that have gone past their due date, one reminder per person.
  await guard("overdue assigned items", async () => {
    const perPerson = new Map<string, { organizationId: string; userId: string; count: number }>();
    const add = (userId: string | null, organizationId: string | null | undefined) => {
      if (!userId || !organizationId) return;
      const key = `${organizationId}|${userId}`;
      const row = perPerson.get(key) ?? { organizationId, userId, count: 0 };
      row.count++;
      perPerson.set(key, row);
    };
    const exceptions = await fetchAll<any>((from, to) =>
      admin.from("exceptions").select("id, assigned_to, entities!entity_id(organization_id)").eq("status", "open").not("assigned_to", "is", null).lt("due_date", today).order("id").range(from, to),
      { maxRows: 20000 }
    );
    for (const x of exceptions) add(x.assigned_to, x.entities?.organization_id);
    const closeTasks = await fetchAll<any>((from, to) =>
      admin.from("close_checklist_items").select("id, assignee_id, close_periods(entities(organization_id))").neq("status", "complete").not("assignee_id", "is", null).lt("due_date", today).order("id").range(from, to),
      { maxRows: 20000 }
    );
    for (const x of closeTasks) add(x.assignee_id, x.close_periods?.entities?.organization_id);
    if (perPerson.size === 0) return;
    await loadFlags([...perPerson.values()].map((p) => p.organizationId));
    for (const p of perPerson.values()) {
      if (!flags(p.organizationId).tasks) continue;
      candidates.push({
        kind: "tasks",
        organizationId: p.organizationId,
        userIds: [p.userId],
        title: `${plural(p.count, "item assigned to you is", "items assigned to you are")} overdue`,
        body: "Exceptions and close tasks past their due date.",
        linkPath: "/reconciliation/exceptions?mine=1",
        dedupeKey: `tasks-overdue:${p.userId}:${week}`,
      });
    }
  });

  result.candidates = candidates.length;
  if (candidates.length === 0) {
    result.durationMs = Date.now() - started;
    return result;
  }

  // 5. Skip what has already been sent, with a few batched lookups instead of one per reminder.
  const sentKeys = new Set<string>();
  await guard("checking what was already sent", async () => {
    for (const part of inChunks(candidates.map((c) => c.dedupeKey), CHUNK)) {
      const { data } = await admin.from("notifications").select("dedupe_key").in("dedupe_key", part);
      for (const r of (data ?? []) as { dedupe_key: string }[]) sentKeys.add(r.dedupe_key);
    }
  });
  const fresh = candidates.filter((c) => !sentKeys.has(c.dedupeKey));
  result.skippedAlreadySent = candidates.length - fresh.length;
  if (fresh.length === 0) {
    result.durationMs = Date.now() - started;
    return result;
  }

  // 6. Who gets each one: the organization's finance team, looked up for all organizations in a few queries.
  const orgIds = [...new Set(fresh.map((c) => c.organizationId))];
  const team = new Map<string, string[]>();
  const orgNames = new Map<string, string>();
  await guard("finding recipients", async () => {
    for (const part of inChunks(orgIds, 50)) {
      const members = await fetchAll<{ organization_id: string; user_id: string; role: string }>((from, to) =>
        admin.from("organization_members").select("organization_id, user_id, role").in("organization_id", part).not("joined_at", "is", null).order("id").range(from, to)
      );
      for (const m of members) if (["owner", "controller", "accountant"].includes(m.role)) team.set(m.organization_id, [...(team.get(m.organization_id) ?? []), m.user_id]);
    }
    for (const part of inChunks(orgIds, CHUNK)) {
      const { data } = await admin.from("organizations").select("id, name").in("id", part);
      for (const o of (data ?? []) as any[]) orgNames.set(o.id, o.name);
    }
  });

  // 7. Send, a few at a time, stopping at the deadline.
  const resolveEmails = adminEmailResolver(admin);
  for (let i = 0; i < fresh.length; i += concurrency) {
    if (overDeadline()) {
      result.timedOut = true;
      break;
    }
    await Promise.all(
      fresh.slice(i, i + concurrency).map(async (c) => {
        const recipients = c.userIds ?? team.get(c.organizationId) ?? [];
        if (recipients.length === 0) return;
        await notify(admin, {
          organizationId: c.organizationId,
          organizationName: orgNames.get(c.organizationId) ?? "",
          actorId: null,
          recipientIds: recipients,
          type: "reminder",
          title: c.title,
          body: c.body,
          linkPath: c.linkPath,
          dedupeKey: c.dedupeKey,
          resolveEmails,
        });
        result.sent++;
        result.byKind[c.kind] = (result.byKind[c.kind] ?? 0) + 1;
      })
    );
  }

  result.durationMs = Date.now() - started;
  return result;
}
