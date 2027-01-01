import { EmailStatusCard, type EmailStatusData } from "@/components/settings/email-status-card";
import { apiKeyProblem, emailConfig } from "@/lib/email";
import { getCurrentMembership } from "@/lib/actions/membership";
import { createClient } from "@/lib/supabase/server";
import { ROLE_LABELS } from "@/lib/permissions";
import { OrganizationNameForm } from "@/components/settings/organization-name-form";
import { withFallback } from "@/lib/safe-query";
import { loadSchemaHealth, sqlFileFor } from "@/components/layout/database-banner";
import { SignoffPolicyToggle } from "@/components/settings/signoff-policy-toggle";

export default async function OrganizationSettingsPage() {
  const membership = await getCurrentMembership();
  if (!membership) return null;

  // Cast to `any`: keeps these reads independent of the generated DB types.
  const supabase = (await createClient()) as any;

  const [{ data: org }, { count: memberCount }, { count: entityCount }] = await Promise.all([
    withFallback(
      () => supabase.from("organizations").select("name, plan, created_at, require_signoff").eq("id", membership.organizationId).single(),
      () => supabase.from("organizations").select("name, plan, created_at").eq("id", membership.organizationId).single()
    ),
    supabase
      .from("organization_members")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", membership.organizationId)
      .not("joined_at", "is", null),
    supabase.from("entities").select("id", { count: "exact", head: true }).eq("organization_id", membership.organizationId),
  ]);

  const schemaChecks = membership.role === "owner" || membership.role === "admin" ? await loadSchemaHealth() : null;
  const showHealth = membership.role === "owner" || membership.role === "admin";

  // The daily job: is its secret set, and when did it last run?
  const cronConfigured = !!process.env.CRON_SECRET;
  const { data: lastJob } = showHealth
    ? await supabase.from("job_runs").select("ran_at, ok, message").eq("job", "daily").order("ran_at", { ascending: false }).limit(1).maybeSingle()
    : { data: null };

  // Email: is it set up, and how have recent emails gone?
  let emailData: EmailStatusData | null = null;
  if (showHealth) {
    const cfg = emailConfig();
    const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
    const { data: recent } = await supabase.from("email_outbox").select("status").gte("created_at", since).limit(5000);
    const counts: Record<string, number> = {};
    for (const r of (recent ?? []) as { status: string }[]) counts[r.status] = (counts[r.status] ?? 0) + 1;
    const { data: bad } = await supabase
      .from("email_outbox")
      .select("id, to_email, kind, last_error, attempts, created_at")
      .in("status", ["failed", "bounced"])
      .order("created_at", { ascending: false })
      .limit(5);
    emailData = {
      configured: cfg.configured,
      keyProblem: apiKeyProblem(process.env.RESEND_API_KEY),
      keyName: "RESEND_API_KEY",
      fromName: "EMAIL_FROM",
      from: cfg.from,
      sandbox: cfg.sandbox,
      counts,
      failures: ((bad ?? []) as any[]).map((r) => ({
        id: r.id,
        to: r.to_email,
        kind: r.kind,
        error: r.last_error,
        attempts: r.attempts,
        when: new Date(r.created_at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }),
      })),
    };
  }

  const details = [
    { label: "Plan", value: org?.plan ? String(org.plan).replace(/^./, (c: string) => c.toUpperCase()) : "—" },
    {
      label: "Created",
      value: org?.created_at
        ? new Date(org.created_at).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })
        : "—",
    },
    { label: "Members", value: String(memberCount ?? 0) },
    { label: "Entities", value: String(entityCount ?? 0) },
    { label: "Your role", value: ROLE_LABELS[membership.role] },
  ];

  return (
    <div className="w-full space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-ink-900">Organization</h1>
        <p className="mt-1 text-sm text-ink-500">The company workspace everyone on your team signs in to.</p>
      </div>

      <section className="rounded-xl border border-ink-100 bg-white p-5 shadow-subtle">
        <OrganizationNameForm name={org?.name ?? membership.organizationName} canEdit={membership.role === "owner"} />
      </section>

      {emailData && <EmailStatusCard data={emailData} />}

      {showHealth && (
        <section className="rounded-xl border border-ink-100 bg-white p-5 shadow-subtle">
          <h2 className="text-[0.9375rem] font-semibold text-ink-900">Automatic daily job</h2>
          <p className="mb-3 mt-0.5 text-xs text-ink-500">Prepares recurring entries and (soon) raises reminders every morning, without anyone pressing a button.</p>
          {!cronConfigured ? (
            <p className="text-sm text-ink-800">
              <span className="font-medium text-status-exception">Not set up.</span> Add an environment variable named <span className="font-medium">CRON_SECRET</span> (a long random string)
              in Vercel under Settings, Environment Variables, then redeploy.
            </p>
          ) : lastJob ? (
            <p className="text-sm text-ink-800">
              <span className={lastJob.ok ? "font-medium text-status-matched" : "font-medium text-status-pending"}>{lastJob.ok ? "Running." : "Ran, needs attention."}</span> Last run{" "}
              {new Date(lastJob.ran_at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}. {lastJob.message}
            </p>
          ) : (
            <p className="text-sm text-ink-800">
              <span className="font-medium">Ready.</span> The secret is set. The first run happens at about 05:00 UTC (6am in Lagos); this will show the result then.
            </p>
          )}
        </section>
      )}

      {showHealth && (
        <section className="rounded-xl border border-ink-100 bg-white p-5 shadow-subtle">
          <h2 className="text-[0.9375rem] font-semibold text-ink-900">Database updates</h2>
          <p className="mb-3 mt-0.5 text-xs text-ink-500">
            Ledgerline&apos;s database is updated with numbered SQL files, run once each in the Supabase SQL editor. This shows which have been run.
          </p>
          {schemaChecks === null ? (
            <p className="text-sm text-ink-700">
              This check isn&apos;t installed yet. Run <span className="font-medium">0017_schema_health.sql</span> in the Supabase SQL editor to turn it on.
            </p>
          ) : (
            <ul className="divide-y divide-ink-100 text-sm">
              {schemaChecks.map((c) => (
                <li key={c.migration} className="flex items-start justify-between gap-4 py-2.5">
                  <span className="text-ink-800">
                    <span className="font-medium text-ink-900">{c.migration}</span> · {c.description}
                    {!c.applied && <span className="block text-xs text-status-exception">Not run yet. Run {sqlFileFor(c.migration)}.</span>}
                  </span>
                  <span className={c.applied ? "text-status-matched" : "font-medium text-status-exception"}>{c.applied ? "Done" : "Missing"}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <section className="rounded-xl border border-ink-100 bg-white p-5 shadow-subtle">
        <h2 className="mb-3 text-[0.9375rem] font-semibold text-ink-900">Approvals</h2>
        <SignoffPolicyToggle initial={!!org?.require_signoff} canEdit={membership.role === "owner"} />
      </section>

      <section className="rounded-xl border border-ink-100 bg-white p-5 shadow-subtle">
        <h2 className="text-[0.9375rem] font-semibold text-ink-900">Details</h2>
        <dl className="mt-3 divide-y divide-ink-100 text-sm">
          {details.map((d) => (
            <div key={d.label} className="flex items-center justify-between py-2.5">
              <dt className="text-ink-500">{d.label}</dt>
              <dd className="font-medium text-ink-900">{d.value}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}
