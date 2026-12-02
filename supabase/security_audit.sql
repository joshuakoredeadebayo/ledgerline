-- A READ-ONLY security check of your database. It changes nothing. Run each block in the Supabase SQL editor and
-- read the results. (A good result is described above each block.)

-- 1. Tables WITHOUT row-level security. A good result is: no rows.
select schemaname, tablename
from pg_tables
where schemaname = 'public' and not rowsecurity
order by tablename;

-- 2. Tables with row-level security but NO policy (nobody but the server can use them). Expected: only rate_limits.
select c.relname as table_name
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity
  and not exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname)
order by 1;

-- 3. Policies that let everyone in. A good result is: no rows.
select tablename, policyname, cmd, qual, with_check
from pg_policies
where schemaname = 'public' and (qual = 'true' or with_check = 'true');

-- 4. Every policy on the bank and QuickBooks connection tables (these were created by hand, not by a migration file).
select tablename, policyname, cmd, roles, qual
from pg_policies
where schemaname = 'public' and tablename in ('plaid_items', 'quickbooks_items')
order by tablename, policyname;

-- 5. Which columns a signed-in session can read on those two tables. After 0024 the token columns must NOT be listed.
select table_name, column_name
from information_schema.column_privileges
where table_schema = 'public' and table_name in ('plaid_items', 'quickbooks_items')
  and grantee = 'authenticated' and privilege_type = 'SELECT'
order by table_name, column_name;

-- 6. Functions that people who are not signed in can run. After 0023, expected: only lookup_invitation.
select p.proname as function_name
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.prokind = 'f'
  and has_function_privilege('anon', p.oid, 'EXECUTE')
order by 1;

-- 7. Functions that run with full database rights (security definer) and whether they fix their search path.
select p.proname as function_name,
       exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%') as search_path_fixed
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.prosecdef
order by 1;
