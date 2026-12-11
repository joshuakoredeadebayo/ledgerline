-- 0025: reliable email. Every email is saved in an outbox before it is sent, so a failure can be retried and its
-- status can be seen (sent, delivered, bounced, failed). Also adds the "system messages" email preference.
-- Safe to run more than once. Run it in the Supabase SQL editor.

create table if not exists email_outbox (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid references organizations(id) on delete cascade,
  -- what the email is for
  kind text not null check (kind in ('invitation', 'welcome', 'notification', 'member', 'test')),
  -- the invitation (or other record) it belongs to, so the page can show its status
  ref_id uuid,
  to_email text not null,
  to_user_id uuid references auth.users(id) on delete set null,
  subject text not null,
  html text not null,
  text_body text not null,
  -- pending: waiting to be sent; sending: being sent right now; sent: accepted by the email service;
  -- delivered: confirmed by the recipient's mail server; failed: could not be sent; bounced: the address rejected it
  status text not null default 'pending' check (status in ('pending', 'sending', 'sent', 'delivered', 'failed', 'bounced')),
  attempts integer not null default 0,
  last_error text,
  provider_id text,
  -- stops the same email being queued twice
  dedupe_key text,
  next_attempt_at timestamptz default now(),
  locked_at timestamptz,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  delivered_at timestamptz
);

-- a plain unique index (rows with no key are all allowed), so the server can say "insert unless this key exists"
create unique index if not exists email_outbox_dedupe_idx on email_outbox (dedupe_key);
-- "what is due to be sent?"
create index if not exists email_outbox_due_idx on email_outbox (next_attempt_at) where status in ('pending', 'failed', 'sending');
create index if not exists email_outbox_org_idx on email_outbox (organization_id, created_at desc);
create index if not exists email_outbox_provider_idx on email_outbox (provider_id) where provider_id is not null;
create index if not exists email_outbox_ref_idx on email_outbox (ref_id) where ref_id is not null;

alter table email_outbox enable row level security;
revoke all on email_outbox from anon;

-- Owners and admins can see the status of their organization's emails. Nobody writes through their own session:
-- emails are queued and updated only by the server.
drop policy if exists "owner admin read email outbox" on email_outbox;
create policy "owner admin read email outbox" on email_outbox for select
  using (organization_id is not null and current_role_in_org(organization_id) = any (array['owner', 'admin']));
revoke insert, update, delete on email_outbox from authenticated;

-- A fifth email preference: recurring entries ready, entries that couldn't be prepared, and other system messages.
do $$
begin
  if to_regclass('public.notification_preferences') is not null then
    alter table notification_preferences add column if not exists email_system boolean not null default true;
  end if;
end;
$$;
