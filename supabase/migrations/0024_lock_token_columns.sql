-- 0024: keeps the bank and QuickBooks access tokens out of reach of ordinary signed-in sessions.
--
-- IMPORTANT: run this ONLY AFTER the matching app update is live (the one that reads these tokens on the server) and you
-- have confirmed that syncing a bank and reading QuickBooks still work. Running it earlier would stop those from working.
--
-- Before: any signed-in member of an organization could, with their own login, ask the database API for the
-- access_token / refresh_token columns of that organization's bank and QuickBooks connections.
-- After: the database refuses to show those columns to a signed-in person's session. The server, which uses the service
-- key, still reads them (see lib/supabase/secrets.ts).
--
-- Safe to run more than once. If a table or column doesn't exist in your database it is skipped.

do $$
declare
  t text;
  safe_cols text;
begin
  foreach t in array array['plaid_items', 'quickbooks_items'] loop
    if to_regclass('public.' || t) is null then
      raise notice 'Skipping %, it does not exist.', t;
      continue;
    end if;

    -- Every column except the secret ones.
    select string_agg(quote_ident(column_name), ', ' order by ordinal_position)
      into safe_cols
      from information_schema.columns
     where table_schema = 'public' and table_name = t
       and column_name not in ('access_token', 'refresh_token');

    execute format('revoke select on public.%I from anon, authenticated', t);
    execute format('grant select (%s) on public.%I to authenticated', safe_cols, t);
    raise notice 'Locked the token columns of %.', t;
  end loop;
end;
$$;
