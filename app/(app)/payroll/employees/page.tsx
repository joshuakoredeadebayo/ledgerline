import Link from "next/link";
import { Plus, Users } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { getCurrentMembership } from "@/lib/actions/membership";
import { can } from "@/lib/permissions";
import { likePattern } from "@/lib/search";
import { formatCurrency } from "@/lib/utils";
import { isMissingTable } from "@/lib/safe-query";
import { PageHeader, PRIMARY_LINK } from "@/components/layout/page-header";
import { EmptyState } from "@/components/shared/empty-state";
import { Badge } from "@/components/ui/badge";
import { PILL, PILL_ACTIVE } from "@/components/ui/pill-styles";
import { PayrollTabs } from "@/components/payroll/payroll-tabs";

const PAGE_SIZE = 50;
const fmtDate = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

export default async function EmployeesPage({ searchParams }: { searchParams: Promise<{ q?: string; status?: string; entity?: string; page?: string }> }) {
  const sp = await searchParams;
  const membership = await getCurrentMembership();
  if (!membership) return null;
  const supabase = (await createClient()) as any;
  const today = new Date().toISOString().slice(0, 10);
  const q = (sp.q ?? "").trim().slice(0, 60);
  const status = sp.status === "left" || sp.status === "all" ? sp.status : "active";
  const page = Math.max(1, Number.parseInt(sp.page ?? "1", 10) || 1);
  const from = (page - 1) * PAGE_SIZE;

  const { data: entityRows } = await supabase.from("entities").select("id, name, currency").is("archived_at", null).order("name");
  const entities: { id: string; name: string; currency: string }[] = entityRows ?? [];
  const entityId = entities.find((e) => e.id === sp.entity)?.id;

  let query = supabase
    .from("employees")
    .select("id, full_name, employee_number, job_title, department, hire_date, termination_date, pay_items, entities!entity_id(name, currency)", { count: "exact" })
    .order("full_name", { ascending: true })
    .range(from, from + PAGE_SIZE - 1);
  if (q.length >= 2) query = query.ilike("full_name", likePattern(q));
  if (status === "active") query = query.or(`termination_date.is.null,termination_date.gte.${today}`);
  if (status === "left") query = query.lt("termination_date", today);
  if (entityId) query = query.eq("entity_id", entityId);
  const { data, count, error } = await query;
  const missing = isMissingTable(error);
  const rows: any[] = data ?? [];
  const total = count ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const canPrepare = can(membership.role, "payroll.prepare");

  const link = (patch: Record<string, string | undefined>) => {
    const p = new URLSearchParams();
    const merged = { q: q || undefined, status: status === "active" ? undefined : status, entity: entityId, ...patch };
    for (const [k, v] of Object.entries(merged)) if (v) p.set(k, v);
    const s = p.toString();
    return `/payroll/employees${s ? `?${s}` : ""}`;
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <PageHeader
        title="Payroll"
        description="Your employees and what each is paid every month."
        actions={
          canPrepare && !missing ? (
            <Link href="/payroll/employees/new" className={PRIMARY_LINK}>
              <Plus className="h-4 w-4" />
              Add employee
            </Link>
          ) : undefined
        }
      />
      <PayrollTabs />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {(["active", "left", "all"] as const).map((s) => (
            <Link key={s} href={link({ status: s === "active" ? undefined : s, page: undefined })} className={s === status ? PILL_ACTIVE : PILL}>
              {s === "active" ? "Current" : s === "left" ? "Left" : "Everyone"}
            </Link>
          ))}
          {entities.length > 1 &&
            entities.map((e) => (
              <Link key={e.id} href={link({ entity: e.id === entityId ? undefined : e.id, page: undefined })} className={e.id === entityId ? PILL_ACTIVE : PILL}>
                {e.name}
              </Link>
            ))}
        </div>
        <form method="get" action="/payroll/employees" className="flex items-center gap-2">
          {status !== "active" && <input type="hidden" name="status" value={status} />}
          {entityId && <input type="hidden" name="entity" value={entityId} />}
          <input name="q" defaultValue={q} placeholder="Search by name" aria-label="Search employees" className="h-10 w-56 rounded-full border border-ink-200 bg-white px-4 text-sm focus:border-accent-500 focus:outline-none focus:ring-1 focus:ring-accent-500" />
        </form>
      </div>

      {missing && (
        <p className="rounded-lg border border-status-pending/30 bg-status-pendingBg px-4 py-3 text-sm text-ink-800">
          Payroll needs the database update <span className="font-medium">0022_payroll.sql</span>.
        </p>
      )}
      {error && !missing && (
        <p role="alert" className="rounded-lg border border-status-exception/20 bg-status-exceptionBg px-4 py-3 text-sm text-status-exception">
          The employees couldn&apos;t be loaded: {error.message}
        </p>
      )}

      {rows.length > 0 ? (
        <div className="overflow-x-auto rounded-2xl border border-ink-100 bg-white shadow-subtle">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-ink-100 bg-ink-50 text-left text-sm font-semibold text-accent-700">
                <th className="px-5 py-3">Employee</th>
                <th className="px-3 py-3">Role</th>
                <th className="px-3 py-3">Entity</th>
                <th className="px-3 py-3 text-right">Monthly gross</th>
                <th className="px-3 py-3">Started</th>
                <th className="px-5 py-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-100">
              {rows.map((e) => {
                const gross = ((e.pay_items ?? []) as { kind: string; amount: number }[]).filter((i) => i.kind === "earning").reduce((n, i) => n + Number(i.amount), 0);
                const left = e.termination_date && e.termination_date < today;
                return (
                  <tr key={e.id} className="hover:bg-ink-50/60">
                    <td className="px-5 py-3.5">
                      <Link href={`/payroll/employees/${e.id}`} className="font-medium text-ink-900 hover:text-accent-700">
                        {e.full_name}
                      </Link>
                      {e.employee_number && <p className="text-xs text-ink-500">#{e.employee_number}</p>}
                    </td>
                    <td className="px-3 py-3.5 text-ink-600">
                      {e.job_title ?? "—"}
                      {e.department && <span className="block text-xs text-ink-400">{e.department}</span>}
                    </td>
                    <td className="px-3 py-3.5 text-ink-600">{e.entities?.name}</td>
                    <td className="px-3 py-3.5 text-right tabular-nums text-ink-900">{formatCurrency(gross, e.entities?.currency ?? "NGN")}</td>
                    <td className="whitespace-nowrap px-3 py-3.5 text-ink-600">{fmtDate(e.hire_date)}</td>
                    <td className="px-5 py-3.5">{left ? <Badge status="neutral" label={`Left ${fmtDate(e.termination_date)}`} /> : <Badge status="matched" label="Current" />}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        !missing &&
        !error && (
          <EmptyState
            icon={<Users className="h-8 w-8" />}
            title={q ? `No one matches “${q}”` : "No employees yet"}
            description={q ? "Try part of a name." : "Add each person with their monthly pay. You can add as many as you need."}
            action={
              canPrepare && !q ? (
                <Link href="/payroll/employees/new" className="text-sm font-medium text-accent-600 hover:text-accent-700">
                  Add the first employee →
                </Link>
              ) : undefined
            }
          />
        )
      )}

      {pages > 1 && (
        <div className="flex items-center justify-between text-sm text-ink-600">
          <span>
            Page {page} of {pages} · {total.toLocaleString()} employees
          </span>
          <div className="flex gap-2">
            {page > 1 && (
              <Link href={link({ page: String(page - 1) })} className="rounded-lg border border-ink-200 bg-white px-3 py-1.5 hover:bg-ink-50">
                Previous
              </Link>
            )}
            {page < pages && (
              <Link href={link({ page: String(page + 1) })} className="rounded-lg border border-ink-200 bg-white px-3 py-1.5 hover:bg-ink-50">
                Next
              </Link>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
