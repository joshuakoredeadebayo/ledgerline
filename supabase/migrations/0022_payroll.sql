-- 0022: payroll. Employees, the payroll rules and accounts for each entity, monthly payroll runs and their
-- per-employee lines. Salary data is sensitive: it is visible only to owners, controllers, accountants and auditors,
-- and an approved run can no longer be changed. Safe to run more than once. Run it in the Supabase SQL editor.

-- ────────────────────────────────────────────────────────────────
-- 1. Employees
-- ────────────────────────────────────────────────────────────────
-- Deliberately no bank account or tax ID numbers: they are not needed to calculate and post payroll, and the less
-- sensitive personal data is held, the less there is to protect.
create table if not exists employees (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  entity_id uuid not null references entities(id) on delete cascade,
  employee_number text,
  full_name text not null check (char_length(full_name) between 1 and 160),
  email text,
  job_title text,
  department text,
  hire_date date not null,
  termination_date date,
  -- rent paid in a year, for rent relief (leave 0 if none)
  annual_rent numeric(16, 2) not null default 0 check (annual_rent >= 0),
  -- [{ "id", "name", "kind": "earning"|"deduction", "amount", "taxable", "pensionable", "basic", "reducesTax" }]
  pay_items jsonb not null default '[]'::jsonb,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (entity_id, employee_number)
);

create index if not exists employees_entity_idx on employees (entity_id, hire_date);
create index if not exists employees_org_idx on employees (organization_id);

-- ────────────────────────────────────────────────────────────────
-- 2. Payroll settings per entity: the accounts to post to and the statutory rules in force
-- ────────────────────────────────────────────────────────────────
create table if not exists payroll_settings (
  entity_id uuid primary key references entities(id) on delete cascade,
  organization_id uuid not null references organizations(id) on delete cascade,
  -- { "salaries_expense": "<account id>", ... }
  accounts jsonb not null default '{}'::jsonb,
  -- tax bands, pension and other rates, in naira and percent (see lib/payroll-defaults.ts)
  rules jsonb not null,
  updated_at timestamptz not null default now()
);

-- ────────────────────────────────────────────────────────────────
-- 3. Payroll runs and their lines
-- ────────────────────────────────────────────────────────────────
create table if not exists payroll_runs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  entity_id uuid not null references entities(id) on delete cascade,
  period_month date not null check (period_month = date_trunc('month', period_month)::date),
  status text not null default 'draft' check (status in ('draft', 'approved', 'journaled')),
  -- the rules used, kept with the run so a later change in the law never rewrites this month
  rules_snapshot jsonb not null,
  headcount integer not null default 0,
  total_gross numeric(18, 2) not null default 0,
  total_paye numeric(18, 2) not null default 0,
  total_pension_employee numeric(18, 2) not null default 0,
  total_pension_employer numeric(18, 2) not null default 0,
  total_nhf numeric(18, 2) not null default 0,
  total_nsitf numeric(18, 2) not null default 0,
  total_itf numeric(18, 2) not null default 0,
  total_other_deductions numeric(18, 2) not null default 0,
  total_net numeric(18, 2) not null default 0,
  total_employer_cost numeric(18, 2) not null default 0,
  created_by uuid references auth.users(id) on delete set null,
  approved_by uuid references auth.users(id) on delete set null,
  approved_at timestamptz,
  journal_entry_id uuid references journal_entries(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (entity_id, period_month)
);

create index if not exists payroll_runs_entity_idx on payroll_runs (entity_id, period_month desc);
create index if not exists payroll_runs_org_idx on payroll_runs (organization_id, period_month desc);

create table if not exists payroll_lines (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references payroll_runs(id) on delete cascade,
  employee_id uuid not null references employees(id) on delete restrict,
  -- kept as they were that month, so a payslip never changes when the employee record does
  employee_name text not null,
  employee_number text,
  job_title text,
  gross numeric(16, 2) not null default 0,
  taxable_monthly numeric(16, 2) not null default 0,
  paye numeric(16, 2) not null default 0,
  pension_employee numeric(16, 2) not null default 0,
  pension_employer numeric(16, 2) not null default 0,
  nhf numeric(16, 2) not null default 0,
  nsitf numeric(16, 2) not null default 0,
  itf numeric(16, 2) not null default 0,
  other_deductions numeric(16, 2) not null default 0,
  net numeric(16, 2) not null default 0,
  employer_cost numeric(16, 2) not null default 0,
  proration_num integer not null default 1,
  proration_den integer not null default 1,
  -- one-off items for this month: [{ "id", "name", "kind", "amount", "taxable", "pensionable" }]
  adjustments jsonb not null default '[]'::jsonb,
  -- { "earnings": [{ "name", "amount" }], "deductions": [...] }
  breakdown jsonb not null default '{}'::jsonb,
  warnings jsonb not null default '[]'::jsonb,
  unique (run_id, employee_id)
);

create index if not exists payroll_lines_run_idx on payroll_lines (run_id, employee_name);
create index if not exists payroll_lines_employee_idx on payroll_lines (employee_id);

-- ────────────────────────────────────────────────────────────────
-- 4. Who can see and change what
-- ────────────────────────────────────────────────────────────────
alter table employees enable row level security;
alter table payroll_settings enable row level security;
alter table payroll_runs enable row level security;
alter table payroll_lines enable row level security;

-- read: owner, controller, accountant, auditor.  prepare: owner, controller, accountant.  approve and settings: owner, controller.
drop policy if exists "payroll staff read employees" on employees;
create policy "payroll staff read employees" on employees for select
  using (current_role_in_org(organization_id) = any (array['owner', 'controller', 'accountant', 'auditor']));
drop policy if exists "payroll preparers write employees" on employees;
create policy "payroll preparers write employees" on employees for all
  using (current_role_in_org(organization_id) = any (array['owner', 'controller', 'accountant']))
  with check (current_role_in_org(organization_id) = any (array['owner', 'controller', 'accountant']));

drop policy if exists "payroll staff read settings" on payroll_settings;
create policy "payroll staff read settings" on payroll_settings for select
  using (current_role_in_org(organization_id) = any (array['owner', 'controller', 'accountant', 'auditor']));
drop policy if exists "payroll approvers write settings" on payroll_settings;
create policy "payroll approvers write settings" on payroll_settings for all
  using (current_role_in_org(organization_id) = any (array['owner', 'controller']))
  with check (current_role_in_org(organization_id) = any (array['owner', 'controller']));

drop policy if exists "payroll staff read runs" on payroll_runs;
create policy "payroll staff read runs" on payroll_runs for select
  using (current_role_in_org(organization_id) = any (array['owner', 'controller', 'accountant', 'auditor']));
drop policy if exists "payroll preparers write runs" on payroll_runs;
create policy "payroll preparers write runs" on payroll_runs for all
  using (current_role_in_org(organization_id) = any (array['owner', 'controller', 'accountant']))
  with check (current_role_in_org(organization_id) = any (array['owner', 'controller', 'accountant']));

drop policy if exists "payroll staff read lines" on payroll_lines;
create policy "payroll staff read lines" on payroll_lines for select
  using (exists (select 1 from payroll_runs r where r.id = payroll_lines.run_id
                 and current_role_in_org(r.organization_id) = any (array['owner', 'controller', 'accountant', 'auditor'])));
drop policy if exists "payroll preparers write lines" on payroll_lines;
create policy "payroll preparers write lines" on payroll_lines for all
  using (exists (select 1 from payroll_runs r where r.id = payroll_lines.run_id
                 and current_role_in_org(r.organization_id) = any (array['owner', 'controller', 'accountant'])))
  with check (exists (select 1 from payroll_runs r where r.id = payroll_lines.run_id
                      and current_role_in_org(r.organization_id) = any (array['owner', 'controller', 'accountant'])));

-- ────────────────────────────────────────────────────────────────
-- 5. Guard rails, enforced in the database so no route around the app can break them
-- ────────────────────────────────────────────────────────────────
-- An approved run is fixed. Approving and journaling need an owner or controller, and with sign-off on, the person
-- who prepared a run can't be the one who approves it.
create or replace function guard_payroll_runs()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  needs_signoff boolean;
begin
  if tg_op = 'DELETE' then
    if old.status <> 'draft' then
      raise exception 'Only a draft payroll run can be deleted.';
    end if;
    return old;
  end if;

  if old.status = 'draft' then
    if new.status = 'approved' then
      if auth.uid() is not null then
        if current_role_in_org(old.organization_id) <> all (array['owner', 'controller']) then
          raise exception 'Only an owner or controller can approve a payroll run.';
        end if;
        select o.require_signoff into needs_signoff from organizations o where o.id = old.organization_id;
        if coalesce(needs_signoff, false) and old.created_by = auth.uid() then
          raise exception 'Sign-off is required: a different person must approve this payroll run.';
        end if;
      end if;
      new.approved_at := coalesce(new.approved_at, now());
    elsif new.status = 'journaled' then
      raise exception 'A payroll run must be approved before its journal entry is prepared.';
    end if;
  elsif old.status = 'approved' then
    if new.status = 'journaled' and auth.uid() is not null
       and current_role_in_org(old.organization_id) <> all (array['owner', 'controller']) then
      raise exception 'Only an owner or controller can prepare the journal entry.';
    end if;
    if new.status not in ('approved', 'journaled')
       or new.period_month <> old.period_month
       or new.entity_id <> old.entity_id
       or new.total_gross <> old.total_gross
       or new.total_net <> old.total_net
       or new.rules_snapshot is distinct from old.rules_snapshot then
      raise exception 'An approved payroll run cannot be changed.';
    end if;
  else
    if new.status <> old.status or (new.journal_entry_id is distinct from old.journal_entry_id and old.journal_entry_id is not null) then
      raise exception 'A payroll run that has been journaled cannot be changed.';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists guard_payroll_runs on payroll_runs;
create trigger guard_payroll_runs before update or delete on payroll_runs for each row execute function guard_payroll_runs();

create or replace function guard_payroll_lines()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  run_status text;
begin
  select status into run_status from payroll_runs where id = coalesce(new.run_id, old.run_id);
  -- no run row means the whole run is being deleted (and it was a draft)
  if run_status is not null and run_status <> 'draft' then
    raise exception 'The lines of an approved payroll run cannot be changed.';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

drop trigger if exists guard_payroll_lines on payroll_lines;
create trigger guard_payroll_lines before insert or update or delete on payroll_lines for each row execute function guard_payroll_lines();

-- Totals are always added up from the lines in one pass, so they can never disagree with them.
create or replace function recalc_payroll_totals(p_run uuid)
returns void
language sql
as $$
  update payroll_runs r set
    headcount = s.n,
    total_gross = s.gross,
    total_paye = s.paye,
    total_pension_employee = s.pe,
    total_pension_employer = s.pr,
    total_nhf = s.nhf,
    total_nsitf = s.nsitf,
    total_itf = s.itf,
    total_other_deductions = s.other,
    total_net = s.net,
    total_employer_cost = s.cost,
    updated_at = now()
  from (
    select count(*)::int as n,
           coalesce(sum(gross), 0) as gross, coalesce(sum(paye), 0) as paye,
           coalesce(sum(pension_employee), 0) as pe, coalesce(sum(pension_employer), 0) as pr,
           coalesce(sum(nhf), 0) as nhf, coalesce(sum(nsitf), 0) as nsitf, coalesce(sum(itf), 0) as itf,
           coalesce(sum(other_deductions), 0) as other, coalesce(sum(net), 0) as net, coalesce(sum(employer_cost), 0) as cost
    from payroll_lines where run_id = p_run
  ) s
  where r.id = p_run;
$$;

grant execute on function recalc_payroll_totals(uuid) to authenticated;
