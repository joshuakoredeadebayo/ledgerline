"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCurrentMembership } from "@/lib/actions/membership";
import { assertPermission } from "@/lib/permissions";
import { syncAllDocuments } from "@/lib/quickbooks/documents";

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const money = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0 && n < 1e13 && Math.abs(n * 100 - Math.round(n * 100)) < 1e-6;

function refresh() {
  revalidatePath("/reminders", "layout");
  revalidatePath("/dashboard");
}

/**
 * Sets, changes or clears a spending limit for one account in one month. An empty amount removes it.
 * The limit tracks money going out of the account (bank side), month by month.
 */
export async function saveBudget(input: {
  entityId: string;
  accountId: string;
  month: string;
  amount: number | null;
  alertPercent: number;
}): Promise<{ error?: string }> {
  const membership = await getCurrentMembership();
  if (!membership) return { error: "Not signed in." };
  assertPermission(membership.role, "journal_entries.draft");
  if (!MONTH_RE.test(input.month)) return { error: "Invalid month." };
  if (!Number.isInteger(input.alertPercent) || input.alertPercent < 1 || input.alertPercent > 100) return { error: "Warn at a share between 1% and 100% of the limit." };

  const supabase = (await createClient()) as any;
  const { data: account } = await supabase.from("accounts").select("id, entity_id, is_reconcilable, archived_at").eq("id", input.accountId).maybeSingle();
  if (!account || account.entity_id !== input.entityId) return { error: "That account isn't part of this entity." };
  if (account.archived_at || !account.is_reconcilable) return { error: "Budgets track bank and card accounts that are being reconciled." };

  const periodMonth = `${input.month}-01`;
  if (input.amount === null) {
    const { error } = await supabase.from("budgets").delete().eq("account_id", input.accountId).eq("period_month", periodMonth);
    if (error) return { error: error.message };
    refresh();
    return {};
  }
  if (!money(input.amount)) return { error: "Enter the limit as a positive amount with at most two decimal places." };

  const { error } = await supabase.from("budgets").upsert(
    {
      organization_id: membership.organizationId,
      entity_id: input.entityId,
      account_id: input.accountId,
      period_month: periodMonth,
      amount: input.amount,
      alert_percent: input.alertPercent,
      created_by: membership.userId,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "account_id,period_month" }
  );
  if (error) return { error: error.message };
  refresh();
  return {};
}

/** Copies last month's limits into a month that has none set yet (limits already set are left alone). */
export async function copyBudgets(input: { entityId: string; fromMonth: string; toMonth: string }): Promise<{ error?: string; copied?: number }> {
  const membership = await getCurrentMembership();
  if (!membership) return { error: "Not signed in." };
  assertPermission(membership.role, "journal_entries.draft");
  if (!MONTH_RE.test(input.fromMonth) || !MONTH_RE.test(input.toMonth) || input.fromMonth === input.toMonth) return { error: "Choose two different months." };

  const supabase = (await createClient()) as any;
  const { data: from } = await supabase.from("budgets").select("account_id, amount, alert_percent").eq("entity_id", input.entityId).eq("period_month", `${input.fromMonth}-01`).limit(1000);
  if (!from || from.length === 0) return { error: `There are no limits set for ${input.fromMonth} to copy.` };
  const { data: existing } = await supabase.from("budgets").select("account_id").eq("entity_id", input.entityId).eq("period_month", `${input.toMonth}-01`).limit(1000);
  const have = new Set(((existing ?? []) as { account_id: string }[]).map((b) => b.account_id));
  const rows = (from as any[])
    .filter((b) => !have.has(b.account_id))
    .map((b) => ({
      organization_id: membership.organizationId,
      entity_id: input.entityId,
      account_id: b.account_id,
      period_month: `${input.toMonth}-01`,
      amount: b.amount,
      alert_percent: b.alert_percent,
      created_by: membership.userId,
    }));
  if (rows.length === 0) return { copied: 0 };
  const { error } = await supabase.from("budgets").insert(rows);
  if (error) return { error: error.message };
  refresh();
  return { copied: rows.length };
}

export interface ReminderSettingsInput {
  invoicesOverdue: boolean;
  billsDue: boolean;
  billDays: number;
  budgets: boolean;
  vat: boolean;
  tasks: boolean;
}

export async function saveReminderSettings(input: ReminderSettingsInput): Promise<{ error?: string }> {
  const membership = await getCurrentMembership();
  if (!membership) return { error: "Not signed in." };
  if (membership.role !== "owner" && membership.role !== "admin") return { error: "Only an owner or admin can change which reminders are sent." };
  if (!Number.isInteger(input.billDays) || input.billDays < 1 || input.billDays > 30) return { error: "Warn about bills between 1 and 30 days ahead." };

  const supabase = (await createClient()) as any;
  const { error } = await supabase.from("reminder_settings").upsert(
    {
      organization_id: membership.organizationId,
      invoices_overdue: !!input.invoicesOverdue,
      bills_due: !!input.billsDue,
      bill_days: input.billDays,
      budgets: !!input.budgets,
      vat: !!input.vat,
      tasks: !!input.tasks,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "organization_id" }
  );
  if (error) return { error: error.message };
  refresh();
  return {};
}

/** Reads invoices and bills from this organization's QuickBooks companies now, instead of waiting for the daily run. */
export async function syncDocumentsNow(): Promise<{ error?: string; companies?: number; documents?: number; failed?: number; note?: string }> {
  const membership = await getCurrentMembership();
  if (!membership) return { error: "Not signed in." };
  assertPermission(membership.role, "journal_entries.draft");

  // The service client is used for QuickBooks sign-in tokens, but only ever for this person's own organization.
  const admin = createAdminClient() as any;
  const r = await syncAllDocuments(admin, {
    organizationId: membership.organizationId,
    staleHours: 5 / 60, // not again within five minutes
    maxCompanies: 20,
    concurrency: 3,
    deadlineAt: Date.now() + 40_000,
  });
  refresh();
  if (r.companies === 0) return { companies: 0, documents: 0, failed: 0, note: "Everything was read a moment ago, or no QuickBooks company is connected." };
  return { companies: r.companies, documents: r.documents, failed: r.failed };
}
