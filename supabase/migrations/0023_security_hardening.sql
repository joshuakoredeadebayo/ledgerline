-- 0023: security hardening. Safe to run more than once. Run it in the Supabase SQL editor.
--
--  1. A login/reset rate limiter that works across all servers.
--  2. Database functions can no longer be called by people who aren't signed in (apart from the one the sign-up page needs).
--  3. The database health check only answers to signed-in people.

-- ────────────────────────────────────────────────────────────────
-- 1. Rate limiter
-- ────────────────────────────────────────────────────────────────
create table if not exists rate_limits (
  key text primary key,
  window_start timestamptz not null default now(),
  hits integer not null default 0
);

create index if not exists rate_limits_window_idx on rate_limits (window_start);

-- No policies on purpose: with row-level security on and no policy, only the server's service key can touch this table.
alter table rate_limits enable row level security;
revoke all on rate_limits from anon, authenticated;

-- Counts one attempt for a key and says whether it is allowed: at most p_limit attempts per p_window_seconds.
-- One statement does the counting, so two simultaneous attempts can never both slip under the limit.
create or replace function rate_limit_hit(p_key text, p_limit integer, p_window_seconds integer)
returns table (allowed boolean, retry_after integer)
language plpgsql security definer
set search_path = public
as $$
declare
  r rate_limits%rowtype;
begin
  if p_key is null or length(p_key) > 200 or p_limit < 1 or p_window_seconds < 1 then
    raise exception 'invalid rate limit request';
  end if;

  insert into rate_limits as t (key, window_start, hits)
  values (p_key, now(), 1)
  on conflict (key) do update set
    hits = case when t.window_start < now() - make_interval(secs => p_window_seconds) then 1 else t.hits + 1 end,
    window_start = case when t.window_start < now() - make_interval(secs => p_window_seconds) then now() else t.window_start end
  returning t.* into r;

  allowed := r.hits <= p_limit;
  retry_after := greatest(0, ceil(extract(epoch from (r.window_start + make_interval(secs => p_window_seconds) - now())))::integer);
  return next;
end;
$$;

revoke all on function rate_limit_hit(text, integer, integer) from public, anon, authenticated;
grant execute on function rate_limit_hit(text, integer, integer) to service_role;

-- ────────────────────────────────────────────────────────────────
-- 2. Functions are for signed-in people only
-- ────────────────────────────────────────────────────────────────
-- By default Postgres lets everyone (including people who aren't signed in) run every function. This closes that,
-- then opens it again for signed-in people and for the server, and for the one function the sign-up page calls.
do $$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure as sig
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prokind = 'f'
  loop
    execute format('revoke execute on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated, service_role', f.sig);
  end loop;
end;
$$;

-- The sign-up page checks an invitation link before the person has an account.
do $$
begin
  if to_regprocedure('lookup_invitation(text)') is not null then
    grant execute on function lookup_invitation(text) to anon, authenticated, service_role;
  end if;
  -- the limiter stays server-only (the loop above would have opened it to signed-in people)
  revoke execute on function rate_limit_hit(text, integer, integer) from public, anon, authenticated;
  grant execute on function rate_limit_hit(text, integer, integer) to service_role;
end;
$$;

-- Functions created from now on are closed to the public by default too (grant them explicitly where they are needed).
alter default privileges in schema public revoke execute on functions from public, anon;
