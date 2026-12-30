-- 0026: inventory. Products, an append-only ledger of stock movements, per-entity settings, and the set-based
-- questions that keep reports fast with many thousands of items. Safe to run more than once.
-- Run it in the Supabase SQL editor.

-- ────────────────────────────────────────────────────────────────
-- 1. Items
-- ────────────────────────────────────────────────────────────────
create table if not exists inventory_items (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  entity_id uuid not null references entities(id) on delete cascade,
  -- stored in capitals, so "ab-1" and "AB-1" are the same item
  sku text not null check (char_length(sku) between 1 and 60),
  name text not null check (char_length(name) between 1 and 200),
  unit text not null default 'pcs' check (char_length(unit) between 1 and 20),
  reorder_point numeric(18, 4) not null default 0 check (reorder_point >= 0),
  active boolean not null default true,
  -- the current position, kept in step with the movements by apply_stock_movements below
  qty_on_hand numeric(18, 4) not null default 0 check (qty_on_hand >= 0),
  stock_value numeric(18, 2) not null default 0 check (stock_value >= 0),
  -- goes up by one with every change; two people changing the same item at once can't overwrite each other
  version integer not null default 0,
  low_stock boolean generated always as (reorder_point > 0 and qty_on_hand <= reorder_point) stored,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (entity_id, sku)
);

create index if not exists inventory_items_list_idx on inventory_items (entity_id, active, sku);
create index if not exists inventory_items_low_idx on inventory_items (entity_id) where low_stock and active;
create index if not exists inventory_items_org_idx on inventory_items (organization_id);
create index if not exists inventory_items_name_trgm_idx on inventory_items using gin (name extensions.gin_trgm_ops);
create index if not exists inventory_items_sku_trgm_idx on inventory_items using gin (sku extensions.gin_trgm_ops);

-- ────────────────────────────────────────────────────────────────
-- 2. Stock movements: a ledger that is only ever added to
-- ────────────────────────────────────────────────────────────────
create table if not exists stock_movements (
  id uuid primary key default gen_random_uuid(),
  -- the order movements happened in, the same for every reader
  seq bigint generated always as identity,
  organization_id uuid not null references organizations(id) on delete cascade,
  entity_id uuid not null references entities(id) on delete cascade,
  item_id uuid not null references inventory_items(id) on delete restrict,
  kind text not null check (kind in ('opening', 'receipt', 'issue', 'adjustment_in', 'adjustment_out')),
  movement_date date not null,
  quantity numeric(18, 4) not null check (quantity > 0),
  unit_cost numeric(18, 4) not null check (unit_cost >= 0),
  total_cost numeric(18, 2) not null check (total_cost >= 0),
  -- the item's position straight after this movement (so any past date can be read without replaying history)
  balance_qty numeric(18, 4) not null check (balance_qty >= 0),
  balance_value numeric(18, 2) not null check (balance_value >= 0),
  reference text,
  notes text,
  -- set once the month has been posted to the books
  journal_entry_id uuid references journal_entries(id) on delete set null,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists stock_movements_item_idx on stock_movements (item_id, seq desc);
create index if not exists stock_movements_entity_date_idx on stock_movements (entity_id, movement_date desc, seq desc);
-- "what hasn't been posted to the books yet?"
create index if not exists stock_movements_unposted_idx on stock_movements (entity_id, movement_date) where journal_entry_id is null;
-- the closing position of each item on a given date
create index if not exists stock_movements_asof_idx on stock_movements (entity_id, item_id, movement_date desc, seq desc);

-- ────────────────────────────────────────────────────────────────
-- 3. Settings per entity
-- ────────────────────────────────────────────────────────────────
create table if not exists inventory_settings (
  entity_id uuid primary key references entities(id) on delete cascade,
  organization_id uuid not null references organizations(id) on delete cascade,
  -- { "inventory_asset": "<account id>", "cogs": "...", "stock_adjustments": "...", "purchases_clearing": "..." }
  accounts jsonb not null default '{}'::jsonb,
  -- also post received stock to the books (leave off if purchases are already recorded in your accounting system)
  post_receipts boolean not null default false,
  updated_at timestamptz not null default now()
);

-- ────────────────────────────────────────────────────────────────
-- 4. Who can see and change what
-- ────────────────────────────────────────────────────────────────
alter table inventory_items enable row level security;
alter table stock_movements enable row level security;
alter table inventory_settings enable row level security;

-- read: owner, controller, accountant, auditor.  write: owner, controller, accountant.  settings: owner, controller.
drop policy if exists "inventory staff read items" on inventory_items;
create policy "inventory staff read items" on inventory_items for select
  using (current_role_in_org(organization_id) = any (array['owner', 'controller', 'accountant', 'auditor']));
drop policy if exists "inventory preparers write items" on inventory_items;
create policy "inventory preparers write items" on inventory_items for all
  using (current_role_in_org(organization_id) = any (array['owner', 'controller', 'accountant']))
  with check (current_role_in_org(organization_id) = any (array['owner', 'controller', 'accountant']));

drop policy if exists "inventory staff read movements" on stock_movements;
create policy "inventory staff read movements" on stock_movements for select
  using (current_role_in_org(organization_id) = any (array['owner', 'controller', 'accountant', 'auditor']));
drop policy if exists "inventory preparers add movements" on stock_movements;
create policy "inventory preparers add movements" on stock_movements for insert
  with check (current_role_in_org(organization_id) = any (array['owner', 'controller', 'accountant']));
-- the only change ever allowed is marking a movement as posted (enforced by the guard below)
drop policy if exists "inventory preparers mark movements posted" on stock_movements;
create policy "inventory preparers mark movements posted" on stock_movements for update
  using (current_role_in_org(organization_id) = any (array['owner', 'controller', 'accountant']))
  with check (current_role_in_org(organization_id) = any (array['owner', 'controller', 'accountant']));

drop policy if exists "inventory staff read settings" on inventory_settings;
create policy "inventory staff read settings" on inventory_settings for select
  using (current_role_in_org(organization_id) = any (array['owner', 'controller', 'accountant', 'auditor']));
drop policy if exists "inventory approvers write settings" on inventory_settings;
create policy "inventory approvers write settings" on inventory_settings for all
  using (current_role_in_org(organization_id) = any (array['owner', 'controller']))
  with check (current_role_in_org(organization_id) = any (array['owner', 'controller']));

-- ────────────────────────────────────────────────────────────────
-- 5. The ledger can only be added to
-- ────────────────────────────────────────────────────────────────
-- A movement can't be edited or deleted: a mistake is corrected with another movement, so the history stays honest.
-- The one change allowed is marking it as posted to the books (or un-marking it when that draft entry is deleted).
-- (Deleting a whole organization or entity still works, because that is a cascade from further up.)
create or replace function guard_stock_movements()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'DELETE' then
    if pg_trigger_depth() > 1 then
      return old;
    end if;
    raise exception 'A stock movement cannot be deleted. Record another movement to correct it.';
  end if;
  if (to_jsonb(new) - 'journal_entry_id') is distinct from (to_jsonb(old) - 'journal_entry_id') then
    raise exception 'A stock movement cannot be changed. Record another movement to correct it.';
  end if;
  return new;
end;
$$;

drop trigger if exists guard_stock_movements on stock_movements;
create trigger guard_stock_movements before update or delete on stock_movements for each row execute function guard_stock_movements();

-- ────────────────────────────────────────────────────────────────
-- 6. Functions
-- ────────────────────────────────────────────────────────────────
-- Saves a batch of movements for one item and its new position in one step, but only if nobody else has changed the
-- item since it was read (the version still matches). Returns false if they have, and the caller works it out again.
-- It runs with the caller's own rights, so the row-level rules above apply.
create or replace function apply_stock_movements(
  p_item uuid,
  p_expected_version integer,
  p_new_qty numeric,
  p_new_value numeric,
  p_movements jsonb
)
returns boolean
language plpgsql
as $$
declare
  v_org uuid;
  v_entity uuid;
begin
  update inventory_items
     set qty_on_hand = p_new_qty, stock_value = p_new_value, version = version + 1, updated_at = now()
   where id = p_item and version = p_expected_version
  returning organization_id, entity_id into v_org, v_entity;

  if not found then
    return false;
  end if;

  insert into stock_movements (organization_id, entity_id, item_id, kind, movement_date, quantity, unit_cost, total_cost, balance_qty, balance_value, reference, notes, created_by)
  select v_org, v_entity, p_item, m.kind, m.movement_date, m.quantity, m.unit_cost, m.total_cost, m.balance_qty, m.balance_value, m.reference, m.notes, auth.uid()
    from jsonb_to_recordset(p_movements) as m(n integer, kind text, movement_date date, quantity numeric, unit_cost numeric, total_cost numeric, balance_qty numeric, balance_value numeric, reference text, notes text)
   order by m.n;

  return true;
end;
$$;

-- Stock on hand and its value for every item on a given date, a page at a time, with the totals for the whole list.
create or replace function inventory_valuation(p_entity uuid, p_as_of date, p_limit integer default 100, p_offset integer default 0)
returns table (item_id uuid, sku text, name text, unit text, qty numeric, value numeric, total_items bigint, total_value numeric)
language sql stable
as $$
  with latest as (
    select distinct on (m.item_id) m.item_id, m.balance_qty, m.balance_value
      from stock_movements m
     where m.entity_id = p_entity and m.movement_date <= p_as_of
     order by m.item_id, m.movement_date desc, m.seq desc
  ), joined as (
    select i.id as item_id, i.sku, i.name, i.unit, l.balance_qty as qty, l.balance_value as value
      from latest l
      join inventory_items i on i.id = l.item_id
     where l.balance_qty > 0 or l.balance_value > 0
  )
  select j.item_id, j.sku, j.name, j.unit, j.qty, j.value, count(*) over () as total_items, sum(j.value) over () as total_value
    from joined j
   order by j.sku
   limit p_limit offset p_offset;
$$;

-- What posting a period would do: the total cost of each kind of movement not yet posted to the books.
create or replace function inventory_posting_preview(p_entity uuid, p_from date, p_to date, p_include_receipts boolean)
returns table (kind text, n bigint, total numeric)
language sql stable
as $$
  select m.kind, count(*), coalesce(sum(m.total_cost), 0)
    from stock_movements m
   where m.entity_id = p_entity and m.movement_date between p_from and p_to and m.journal_entry_id is null
     and m.kind <> 'opening' and (m.kind <> 'receipt' or p_include_receipts)
   group by m.kind;
$$;

-- Marks the period's unposted movements as posted to the given journal entry and returns their totals, in one step, so
-- a movement added at the same moment is either in the entry or still waiting, never lost.
create or replace function post_inventory_period(p_entity uuid, p_from date, p_to date, p_entry uuid, p_include_receipts boolean)
returns table (kind text, n bigint, total numeric)
language sql
as $$
  with marked as (
    update stock_movements m
       set journal_entry_id = p_entry
     where m.entity_id = p_entity and m.movement_date between p_from and p_to and m.journal_entry_id is null
       and m.kind <> 'opening' and (m.kind <> 'receipt' or p_include_receipts)
    returning m.kind, m.total_cost
  )
  select marked.kind, count(*), coalesce(sum(marked.total_cost), 0) from marked group by marked.kind;
$$;

grant execute on function apply_stock_movements(uuid, integer, numeric, numeric, jsonb) to authenticated;
grant execute on function inventory_valuation(uuid, date, integer, integer) to authenticated;
grant execute on function inventory_posting_preview(uuid, date, date, boolean) to authenticated;
grant execute on function post_inventory_period(uuid, date, date, uuid, boolean) to authenticated;
