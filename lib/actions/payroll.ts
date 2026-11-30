"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getCurrentMembership } from "@/lib/actions/membership";
import { assertPermission } from "@/lib/permissions";
import { fetchAll } from "@/lib/fetch-all";
import { buildPayrollJournal, PAYROLL_ACCOUNT_ROLES, type PayrollAccountRole } from "@/lib/payroll";
import { NIGERIA_2026_RULES, parseRules, type RulesJson } from "@/lib/payroll-defaults";
import { buildLine, buildRunLines, type EmployeeRecord, type LineRecord, type StoredItem } from "@/lib/payroll-run";

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_EMPLOYEES = 20000;
const BATCH = 500;

const lastDay = (month: string) => {
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7));
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;
};
const monthTitle = (month: string) => new Date(`${month}-15T12:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
const twoDecimals = (n: number) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6;
const chunks = <T,>(items: T[], size: number) => {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};

function refresh(runId?: string) {
  revalidatePath("/payroll", "layout");
  if (runId) revalidatePath(`/payroll/runs/${runId}`);
}

type Membership = NonNullable<Awaited<ReturnType<typeof getCurrentMembership>>>;

/** Payroll changes are logged without salary figures: who did what, and to which record. */
async function audit(supabase: any, m: Membership, entityId: string | null, action: string, targetTable: string, targetId: string, after: Record<string, unknown> = {}) {
  await supabase.from("audit_log").insert({ organization_id: m.organizationId, entity_id: entityId, actor_id: m.userId, action, target_table: targetTable, target_id: targetId, after });
}

// ────────────────────────────────────────────────────────────────
// Employees
// ────────────────────────────────────────────────────────────────

export interface EmployeeInput {
  id?: string;
  entityId: string;
  employeeNumber: string;
  fullName: string;
  email: string;
  jobTitle: string;
  department: string;
  hireDate: string;
  terminationDate: string;
  annualRent: number;
  payItems: { id: string; name: string; kind: "earning" | "deduction"; amount: number; taxable: boolean; pensionable: boolean; basic: boolean; reducesTax: boolean }[];
}

export async function saveEmployee(input: EmployeeInput): Promise<{ error?: string; id?: string }> {
  const membership = await getCurrentMembership();
  if (!membership) return { error: "Not signed in." };
  assertPermission(membership.role, "payroll.prepare");

  const name = input.fullName.trim();
  if (!name || name.length > 160) return { error: "Enter the employee's full name." };
  if (!DATE_RE.test(input.hireDate)) return { error: "Enter a valid start date." };
  if (input.terminationDate && (!DATE_RE.test(input.terminationDate) || input.terminationDate < input.hireDate)) return { error: "The leaving date can't be before the start date." };
  if (input.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email.trim())) return { error: "That email address doesn't look right." };
  if (!Number.isFinite(input.annualRent) || input.annualRent < 0 || input.annualRent > 1e11 || !twoDecimals(input.annualRent)) return { error: "Annual rent must be an amount with at most two decimal places." };
  if (input.payItems.length > 20) return { error: "An employee can have at most 20 pay items." };
  if (input.payItems.filter((i) => i.kind === "earning" && i.basic).length > 1) return { error: "Only one earning can be the basic salary." };
  for (const i of input.payItems) {
    if (!i.name.trim() || i.name.trim().length > 60) return { error: "Every pay item needs a name of up to 60 characters." };
    if (!Number.isFinite(i.amount) || i.amount < 0 || i.amount > 1e11 || !twoDecimals(i.amount)) return { error: `“${i.name}”: enter a positive amount with at most two decimal places.` };
  }

  const supabase = (await createClient()) as any;
  const { data: entity } = await supabase.from("entities").select("id, archived_at").eq("id", input.entityId).maybeSingle();
  if (!entity || entity.archived_at) return { error: "Choose an active entity." };

  const record = {
    entity_id: input.entityId,
    employee_number: input.employeeNumber.trim() || null,
    full_name: name,
    email: input.email.trim() || null,
    job_title: input.jobTitle.trim() || null,
    department: input.department.trim() || null,
    hire_date: input.hireDate,
    termination_date: input.terminationDate || null,
    annual_rent: input.annualRent,
    pay_items: input.payItems.map((i) => ({ id: i.id, name: i.name.trim(), kind: i.kind, amount: i.amount, taxable: i.taxable, pensionable: i.pensionable, basic: i.basic, reducesTax: i.reducesTax })),
    updated_at: new Date().toISOString(),
  };

  const duplicate = (code?: string) => (code === "23505" ? "Another employee in this entity already has that employee number." : null);
  if (input.id) {
    const { data, error } = await supabase.from("employees").update(record).eq("id", input.id).select("id");
    if (error) return { error: duplicate(error.code) ?? error.message };
    if (!data || data.length === 0) return { error: "That employee wasn't found." };
    await audit(supabase, membership, input.entityId, "payroll.employee_updated", "employees", input.id, { name });
    refresh();
    return { id: input.id };
  }
  const { data, error } = await supabase.from("employees").insert({ ...record, organization_id: membership.organizationId, created_by: membership.userId }).select("id").single();
  if (error || !data) return { error: (error && duplicate(error.code)) || error?.message || "Could not save the employee." };
  await audit(supabase, membership, input.entityId, "payroll.employee_added", "employees", data.id, { name });
  refresh();
  return { id: data.id };
}

/** Removes an employee who has never been paid. Anyone with payroll history is marked as having left instead. */
export async function deleteEmployee(id: string): Promise<{ error?: string }> {
  const membership = await getCurrentMembership();
  if (!membership) return { error: "Not signed in." };
  assertPermission(membership.role, "payroll.prepare");
  const supabase = (await createClient()) as any;
  const { count } = await supabase.from("payroll_lines").select("id", { count: "exact", head: true }).eq("employee_id", id);
  if ((count ?? 0) > 0) return { error: "This employee appears in past payroll runs, so they can't be deleted. Set a leaving date instead." };
  const { data: emp } = await supabase.from("employees").select("id, entity_id, full_name").eq("id", id).maybeSingle();
  if (!emp) return { error: "That employee wasn't found." };
  const { error } = await supabase.from("employees").delete().eq("id", id);
  if (error) return { error: error.message };
  await audit(supabase, membership, emp.entity_id, "payroll.employee_deleted", "employees", id, { name: emp.full_name });
  refresh();
  return {};
}

// ────────────────────────────────────────────────────────────────
// Settings: the rules and the accounts
// ────────────────────────────────────────────────────────────────

async function ensureSettings(supabase: any, m: Membership, entityId: string): Promise<{ rules: RulesJson; accounts: Record<string, string> }> {
  const { data } = await supabase.from("payroll_settings").select("rules, accounts").eq("entity_id", entityId).maybeSingle();
  if (data) return { rules: data.rules as RulesJson, accounts: (data.accounts ?? {}) as Record<string, string> };
  await supabase.from("payroll_settings").insert({ entity_id: entityId, organization_id: m.organizationId, rules: NIGERIA_2026_RULES, accounts: {} });
  return { rules: NIGERIA_2026_RULES, accounts: {} };
}

export async function savePayrollSettings(input: { entityId: string; accounts: Record<string, string>; rules: RulesJson }): Promise<{ error?: string }> {
  const membership = await getCurrentMembership();
  if (!membership) return { error: "Not signed in." };
  assertPermission(membership.role, "payroll.approve");

  const parsed = parseRules(input.rules);
  if (parsed.problems.length > 0) return { error: parsed.problems[0] };

  const supabase = (await createClient()) as any;
  const ids = Object.values(input.accounts).filter(Boolean);
  if (ids.length > 0) {
    const { data: accounts } = await supabase.from("accounts").select("id, entity_id, account_type, archived_at").in("id", ids);
    const byId = new Map<string, any>(((accounts ?? []) as any[]).map((a) => [a.id, a]));
    for (const role of PAYROLL_ACCOUNT_ROLES) {
      const id = input.accounts[role.role];
      if (!id) continue;
      const a = byId.get(id);
      if (!a || a.entity_id !== input.entityId || a.archived_at) return { error: `“${role.label}” must be an active account of this entity.` };
      if (a.account_type !== role.type) return { error: `“${role.label}” must be ${role.type === "expense" ? "an expense" : "a liability"} account.` };
    }
  }

  const { error } = await supabase
    .from("payroll_settings")
    .upsert({ entity_id: input.entityId, organization_id: membership.organizationId, accounts: input.accounts, rules: input.rules, updated_at: new Date().toISOString() }, { onConflict: "entity_id" });
  if (error) return { error: error.message };
  await audit(supabase, membership, input.entityId, "payroll.settings_saved", "payroll_settings", input.entityId);
  refresh();
  return {};
}

const TYPE_RANGES: Record<string, number> = { asset: 1000, liability: 2000, equity: 3000, revenue: 4000, expense: 5000 };

/** Creates any of the eleven payroll accounts the entity doesn't have yet, and selects them. */
export async function createPayrollAccounts(entityId: string): Promise<{ error?: string; accounts?: Record<string, string> }> {
  const membership = await getCurrentMembership();
  if (!membership) return { error: "Not signed in." };
  assertPermission(membership.role, "payroll.approve");
  const supabase = (await createClient()) as any;

  const settings = await ensureSettings(supabase, membership, entityId);
  const accounts: Record<string, string> = { ...settings.accounts };

  const nextCode = async (type: string) => {
    const base = TYPE_RANGES[type] ?? 9000;
    const { data } = await supabase.from("accounts").select("code").eq("entity_id", entityId).eq("account_type", type);
    const used = ((data ?? []) as { code: string }[]).map((a) => parseInt(a.code, 10)).filter((n) => Number.isFinite(n) && n >= base && n < base + 1000);
    return String(used.length > 0 ? Math.max(...used) + 1 : base);
  };

  try {
    for (const role of PAYROLL_ACCOUNT_ROLES) {
      if (accounts[role.role]) continue;
      const { data: existing } = await supabase.from("accounts").select("id").eq("entity_id", entityId).eq("name", role.defaultName).is("archived_at", null).maybeSingle();
      if (existing) {
        accounts[role.role] = existing.id;
        continue;
      }
      let made: string | null = null;
      for (let attempt = 0; attempt < 3 && !made; attempt++) {
        const { data, error } = await supabase
          .from("accounts")
          .insert({ entity_id: entityId, name: role.defaultName, account_type: role.type, code: await nextCode(role.type), is_reconcilable: false })
          .select("id")
          .single();
        if (!error && data) made = data.id;
        else if (error?.code !== "23505") throw new Error(error?.message ?? "Could not create an account.");
      }
      if (!made) throw new Error("Could not create an account.");
      accounts[role.role] = made;
    }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Could not create the payroll accounts." };
  }

  const { error } = await supabase.from("payroll_settings").update({ accounts, updated_at: new Date().toISOString() }).eq("entity_id", entityId);
  if (error) return { error: error.message };
  await audit(supabase, membership, entityId, "payroll.accounts_created", "payroll_settings", entityId);
  refresh();
  return { accounts };
}

// ────────────────────────────────────────────────────────────────
// Payroll runs
// ────────────────────────────────────────────────────────────────

async function loadEmployees(supabase: any, entityId: string, month: string): Promise<EmployeeRecord[]> {
  const monthStart = `${month}-01`;
  const monthEnd = lastDay(month);
  return fetchAll<EmployeeRecord>(
    (from, to) =>
      supabase
        .from("employees")
        .select("id, full_name, employee_number, job_title, hire_date, termination_date, annual_rent, pay_items")
        .eq("entity_id", entityId)
        .lte("hire_date", monthEnd)
        .or(`termination_date.is.null,termination_date.gte.${monthStart}`)
        .order("id")
        .range(from, to),
    { maxRows: MAX_EMPLOYEES }
  );
}

async function insertLines(supabase: any, runId: string, lines: LineRecord[]): Promise<string | null> {
  for (const part of chunks(lines, BATCH)) {
    const { error } = await supabase.from("payroll_lines").insert(part.map((l) => ({ ...l, run_id: runId })));
    if (error) return error.message;
  }
  return null;
}

/** Works out everyone's pay for a month and saves it as a draft run, for checking before approval. */
export async function createPayrollRun(input: { entityId: string; month: string }): Promise<{ error?: string; id?: string }> {
  const membership = await getCurrentMembership();
  if (!membership) return { error: "Not signed in." };
  assertPermission(membership.role, "payroll.prepare");
  if (!MONTH_RE.test(input.month)) return { error: "Choose a month." };

  const supabase = (await createClient()) as any;
  const { data: entity } = await supabase.from("entities").select("id, archived_at").eq("id", input.entityId).maybeSingle();
  if (!entity || entity.archived_at) return { error: "Choose an active entity." };

  const settings = await ensureSettings(supabase, membership, input.entityId);
  const parsed = parseRules(settings.rules);
  if (!parsed.rules) return { error: `The payroll rules need attention: ${parsed.problems[0]}` };

  const monthStart = `${input.month}-01`;
  let employees: EmployeeRecord[];
  try {
    employees = await loadEmployees(supabase, input.entityId, input.month);
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Could not load the employees." };
  }
  if (employees.length === 0) return { error: "No employees were employed in that month. Add employees first." };

  const { lines } = buildRunLines(employees, parsed.rules, monthStart);
  if (lines.length === 0) return { error: "Nobody was employed in that month." };

  const { data: run, error } = await supabase
    .from("payroll_runs")
    .insert({ organization_id: membership.organizationId, entity_id: input.entityId, period_month: monthStart, status: "draft", rules_snapshot: settings.rules, created_by: membership.userId })
    .select("id")
    .single();
  if (error || !run) return { error: error?.code === "23505" ? `A payroll run for ${monthTitle(input.month)} already exists for this entity.` : (error?.message ?? "Could not create the run.") };

  const failure = await insertLines(supabase, run.id, lines);
  if (failure) {
    await supabase.from("payroll_runs").delete().eq("id", run.id);
    return { error: failure };
  }
  await supabase.rpc("recalc_payroll_totals", { p_run: run.id });
  await audit(supabase, membership, input.entityId, "payroll.run_created", "payroll_runs", run.id, { month: input.month, employees: lines.length });
  refresh(run.id);
  return { id: run.id };
}

async function loadDraftRun(supabase: any, runId: string) {
  const { data: run } = await supabase.from("payroll_runs").select("id, organization_id, entity_id, period_month, status, rules_snapshot, created_by").eq("id", runId).maybeSingle();
  return run as any | null;
}

/** Re-reads the employees' current pay details and recalculates every line of a draft run, keeping one-off adjustments. */
export async function recalculatePayrollRun(runId: string): Promise<{ error?: string }> {
  const membership = await getCurrentMembership();
  if (!membership) return { error: "Not signed in." };
  assertPermission(membership.role, "payroll.prepare");
  const supabase = (await createClient()) as any;
  const run = await loadDraftRun(supabase, runId);
  if (!run) return { error: "Payroll run not found." };
  if (run.status !== "draft") return { error: "Only a draft run can be recalculated." };

  const parsed = parseRules(run.rules_snapshot);
  if (!parsed.rules) return { error: parsed.problems[0] };
  const month = String(run.period_month).slice(0, 7);

  const existing = await fetchAll<{ employee_id: string; adjustments: StoredItem[] }>((from, to) =>
    supabase.from("payroll_lines").select("employee_id, adjustments").eq("run_id", runId).order("id").range(from, to)
  );
  const adjustments = new Map(existing.map((l) => [l.employee_id, l.adjustments ?? []]));
  const employees = await loadEmployees(supabase, run.entity_id, month);
  const { lines } = buildRunLines(employees, parsed.rules, `${month}-01`, adjustments);

  const { error: deleteError } = await supabase.from("payroll_lines").delete().eq("run_id", runId);
  if (deleteError) return { error: deleteError.message };
  const failure = await insertLines(supabase, runId, lines);
  if (failure) return { error: `${failure}. Press Recalculate again.` };
  await supabase.rpc("recalc_payroll_totals", { p_run: runId });
  refresh(runId);
  return {};
}

export interface AdjustmentInput {
  id: string;
  name: string;
  kind: "earning" | "deduction";
  amount: number;
  taxable: boolean;
  pensionable: boolean;
}

/** Sets the one-off items (a bonus, an unpaid day) for one employee in a draft run, and recalculates their line. */
export async function saveAdjustments(input: { runId: string; employeeId: string; adjustments: AdjustmentInput[] }): Promise<{ error?: string }> {
  const membership = await getCurrentMembership();
  if (!membership) return { error: "Not signed in." };
  assertPermission(membership.role, "payroll.prepare");
  if (input.adjustments.length > 10) return { error: "At most 10 one-off items per employee." };
  for (const a of input.adjustments) {
    if (!a.name.trim() || a.name.trim().length > 60) return { error: "Every item needs a name of up to 60 characters." };
    if (!Number.isFinite(a.amount) || a.amount < 0 || a.amount > 1e11 || !twoDecimals(a.amount)) return { error: `“${a.name}”: enter a positive amount with at most two decimal places.` };
  }

  const supabase = (await createClient()) as any;
  const run = await loadDraftRun(supabase, input.runId);
  if (!run) return { error: "Payroll run not found." };
  if (run.status !== "draft") return { error: "Only a draft run can be adjusted." };
  const parsed = parseRules(run.rules_snapshot);
  if (!parsed.rules) return { error: parsed.problems[0] };

  const { data: emp } = await supabase
    .from("employees")
    .select("id, full_name, employee_number, job_title, hire_date, termination_date, annual_rent, pay_items")
    .eq("id", input.employeeId)
    .maybeSingle();
  if (!emp) return { error: "Employee not found." };

  const stored: StoredItem[] = input.adjustments.map((a) => ({ id: a.id, name: a.name.trim(), kind: a.kind, amount: a.amount, taxable: a.taxable, pensionable: a.pensionable, basic: false }));
  const line = buildLine(emp as EmployeeRecord, parsed.rules, `${String(run.period_month).slice(0, 7)}-01`, stored);
  if (!line) return { error: "That employee wasn't employed in this month." };

  const { employee_id, ...columns } = line;
  const { error } = await supabase.from("payroll_lines").update(columns).eq("run_id", input.runId).eq("employee_id", employee_id);
  if (error) return { error: error.message };
  await supabase.rpc("recalc_payroll_totals", { p_run: input.runId });
  refresh(input.runId);
  return {};
}

export async function approvePayrollRun(runId: string): Promise<{ error?: string }> {
  const membership = await getCurrentMembership();
  if (!membership) return { error: "Not signed in." };
  assertPermission(membership.role, "payroll.approve");
  const supabase = (await createClient()) as any;
  const run = await loadDraftRun(supabase, runId);
  if (!run) return { error: "Payroll run not found." };
  if (run.status !== "draft") return { error: "This run has already been approved." };

  const { count: negativeCount } = await supabase.from("payroll_lines").select("id", { count: "exact", head: true }).eq("run_id", runId).lt("net", 0);
  if ((negativeCount ?? 0) > 0) return { error: `${negativeCount} employee${negativeCount === 1 ? " has" : "s have"} negative net pay. Fix the deductions or adjustments before approving.` };

  const { data, error } = await supabase.from("payroll_runs").update({ status: "approved", approved_by: membership.userId, updated_at: new Date().toISOString() }).eq("id", runId).eq("status", "draft").select("id");
  if (error) return { error: error.message };
  if (!data || data.length === 0) return { error: "The run could not be approved. It may have changed." };
  await audit(supabase, membership, run.entity_id, "payroll.run_approved", "payroll_runs", runId, { month: String(run.period_month).slice(0, 7) });
  refresh(runId);
  return {};
}

/** Turns an approved run into a draft journal entry (salaries, employer contributions, and what is owed to staff and authorities). */
export async function preparePayrollJournal(runId: string): Promise<{ error?: string; entryId?: string }> {
  const membership = await getCurrentMembership();
  if (!membership) return { error: "Not signed in." };
  assertPermission(membership.role, "payroll.approve");
  const supabase = (await createClient()) as any;

  const { data: run } = await supabase.from("payroll_runs").select("*").eq("id", runId).maybeSingle();
  if (!run) return { error: "Payroll run not found." };
  if (run.status !== "approved") return { error: run.status === "journaled" ? "The journal entry has already been prepared." : "Approve the run first." };

  const { data: settings } = await supabase.from("payroll_settings").select("accounts").eq("entity_id", run.entity_id).maybeSingle();
  const cents = (n: unknown) => Math.round(Number(n) * 100);
  const journal = buildPayrollJournal(
    {
      grossCents: cents(run.total_gross),
      payeCents: cents(run.total_paye),
      pensionEmployeeCents: cents(run.total_pension_employee),
      pensionEmployerCents: cents(run.total_pension_employer),
      nhfCents: cents(run.total_nhf),
      nsitfCents: cents(run.total_nsitf),
      itfCents: cents(run.total_itf),
      otherDeductionsCents: cents(run.total_other_deductions),
      netCents: cents(run.total_net),
      employerCostCents: cents(run.total_employer_cost),
    },
    (settings?.accounts ?? {}) as Partial<Record<PayrollAccountRole, string>>
  );
  if (journal.problems.length > 0) return { error: journal.problems[0] };

  const month = String(run.period_month).slice(0, 7);
  const { data: entry, error } = await supabase
    .from("journal_entries")
    .insert({ entity_id: run.entity_id, entry_date: lastDay(month), description: `Payroll for ${monthTitle(month)}`, status: "draft", created_by: membership.userId })
    .select("id")
    .single();
  if (error || !entry) return { error: error?.message ?? "Could not create the journal entry." };

  const { error: linesError } = await supabase.from("journal_entry_lines").insert(journal.lines.map((l) => ({ journal_entry_id: entry.id, account_id: l.accountId, debit: l.debit, credit: l.credit, memo: l.memo })));
  if (linesError) {
    await supabase.from("journal_entries").delete().eq("id", entry.id);
    return { error: linesError.message };
  }
  const { error: linkError } = await supabase.from("payroll_runs").update({ status: "journaled", journal_entry_id: entry.id, updated_at: new Date().toISOString() }).eq("id", runId);
  if (linkError) return { error: `The journal entry was created but couldn't be linked: ${linkError.message}`, entryId: entry.id };

  await audit(supabase, membership, run.entity_id, "payroll.journal_prepared", "payroll_runs", runId, { journal_entry_id: entry.id });
  revalidatePath("/journal-entries");
  refresh(runId);
  return { entryId: entry.id };
}

export async function deletePayrollRun(runId: string): Promise<{ error?: string }> {
  const membership = await getCurrentMembership();
  if (!membership) return { error: "Not signed in." };
  assertPermission(membership.role, "payroll.prepare");
  const supabase = (await createClient()) as any;
  const run = await loadDraftRun(supabase, runId);
  if (!run) return { error: "Payroll run not found." };
  if (run.status !== "draft") return { error: "Only a draft run can be deleted." };
  const { error } = await supabase.from("payroll_runs").delete().eq("id", runId);
  if (error) return { error: error.message };
  await audit(supabase, membership, run.entity_id, "payroll.run_deleted", "payroll_runs", runId, { month: String(run.period_month).slice(0, 7) });
  refresh();
  return {};
}
