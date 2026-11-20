-- 0021: reminders. Overdue invoices and upcoming bills (read from QuickBooks), monthly spending limits
-- (budgets), and the settings that control which reminders are sent. Safe to run more than once.
-- Run it in the Supabase SQL editor.

-- ────────────────────────────────────────────────────────────────
-- 1. Invoices and bills read from QuickBooks (a read-only copy)
-- ────────────────────────────────────────────────────────────────
alter table quickbooks_items add column if not exists docs_synced_at timestamptz;
alter table quickbooks_items add column if not exists docs_sync_error text;

create table if not exists external_documents (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  quickbooks_item_id uuid not null references quickbooks_items(id) on delete cascade,
  entity_id uuid references entities(id) on delete set null,
  kind text not null check (kind in ('invoice', 'bill')),
  qb_id text not null,
  doc_number text,
  party_name text,
  issue_date date,
  due_date date,
  total numeric(16, 2) not null default 0,
  balance numeric(16, 2) not null default 0,
  currency text not null default 'USD',
  synced_at timestamptz not null default now(),
  unique (quickbooks_item_id, kind, qb_id)
);

-- Only documents that still have money outstanding are ever asked about, so only those are indexed.
create index if not exists external_documents_open_idx on external_documents (organization_id, kind, due_date) where balance > 0;

alter table external_documents enable row level security;

drop policy if exists "members read external documents" on external_documents;
create policy "members read external documents" on external_documents for select using (is_org_member(organization_id));
-- Nothing writes here except the server (which bypasses these rules), so there are no insert or update policies.

-- ────────────────────────────────────────────────────────────────
-- 2. Budgets: a spending limit for an account in a month
-- ────────────────────────────────────────────────────────────────
create table if not exists budgets (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  entity_id uuid not null references entities(id) on delete cascade,
  account_id uuid not null references accounts(id) on delete cascade,
  -- always the first day of the month
  period_month date not null check (period_month = date_trunc('month', period_month)::date),
  amount numeric(16, 2) not null check (amount >= 0),
  -- warn when spending reaches this share of the limit
  alert_percent integer not null default 80 check (alert_percent between 1 and 100),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (account_id, period_month)
);

create index if not exists budgets_org_month_idx on budgets (organization_id, period_month);
create index if not exists budgets_entity_month_idx on budgets (entity_id, period_month);

alter table budgets enable row level security;

drop policy if exists "members read budgets" on budgets;
create policy "members read budgets" on budgets for select using (is_org_member(organization_id));

drop policy if exists "accountant+ write budgets" on budgets;
create policy "accountant+ write budgets" on budgets for all
  using (current_role_in_org(organization_id) = any (array['owner', 'controller', 'accountant']))
  with check (current_role_in_org(organization_id) = any (array['owner', 'controller', 'accountant']));

-- ────────────────────────────────────────────────────────────────
-- 3. Which reminders an organization wants
-- ────────────────────────────────────────────────────────────────
create table if not exists reminder_settings (
  organization_id uuid primary key references organizations(id) on delete cascade,
  invoices_overdue boolean not null default true,
  bills_due boolean not null default true,
  bill_days integer not null default 7 check (bill_days between 1 and 30),
  budgets boolean not null default true,
  vat boolean not null default true,
  tasks boolean not null default true,
  updated_at timestamptz not null default now()
);

alter table reminder_settings enable row level security;

drop policy if exists "members read reminder settings" on reminder_settings;
create policy "members read reminder settings" on reminder_settings for select using (is_org_member(organization_id));

drop policy if exists "owner admin write reminder settings" on reminder_settings;
create policy "owner admin write reminder settings" on reminder_settings for all
  using (current_role_in_org(organization_id) = any (array['owner', 'admin']))
  with check (current_role_in_org(organization_id) = any (array['owner', 'admin']));

-- ────────────────────────────────────────────────────────────────
-- 4. Set-based questions, answered in one pass for every organization at once
-- ────────────────────────────────────────────────────────────────
-- These keep the daily reminder run to a handful of database calls however many organizations there are.

-- Overdue invoices, and bills due within the organization's chosen window (or already overdue).
create or replace function document_reminders(p_today date)
returns table (organization_id uuid, kind text, currency text, n bigint, total numeric, oldest date)
language sql stable
as $$
  select d.organization_id, d.kind, d.currency, count(*) as n, sum(d.balance) as total, min(d.due_date) as oldest
  from external_documents d
  left join reminder_settings s on s.organization_id = d.organization_id
  where d.balance > 0
    and d.due_date is not null
    and (
      (d.kind = 'invoice' and d.due_date < p_today and coalesce(s.invoices_overdue, true))
      or (d.kind = 'bill' and d.due_date <= p_today + coalesce(s.bill_days, 7) and coalesce(s.bills_due, true))
    )
  group by d.organization_id, d.kind, d.currency;
$$;

-- Each budget for a month with what has been spent: money that left the account (bank side), excluding excluded items.
create or replace function budget_status(p_month date)
returns table (budget_id uuid, organization_id uuid, entity_id uuid, account_id uuid, amount numeric, alert_percent integer, spent numeric)
language sql stable
as $$
  select b.id, b.organization_id, b.entity_id, b.account_id, b.amount, b.alert_percent, coalesce(sum(t.amount), 0) as spent
  from budgets b
  left join transactions t
    on t.account_id = b.account_id
   and t.transaction_date >= b.period_month
   and t.transaction_date < (b.period_month + interval '1 month')
   and t.amount > 0
   and t.status <> 'excluded'
   and (t.source = 'plaid' or t.raw_payload ->> 'side' = 'bank')
  where b.period_month = date_trunc('month', p_month)::date
  group by b.id;
$$;

grant execute on function document_reminders(date) to authenticated;
grant execute on function budget_status(date) to authenticated;

create index if not exists transactions_account_date_idx on transactions (account_id, transaction_date);

-- Reminders are sent at most once for the same thing; this lets that check be a quick lookup.
create index if not exists notifications_dedupe_idx on notifications (dedupe_key) where dedupe_key is not null;
-- Overdue assigned items (the daily "you have overdue items" reminder).
create index if not exists exceptions_due_idx on exceptions (due_date) where status = 'open' and assigned_to is not null;
