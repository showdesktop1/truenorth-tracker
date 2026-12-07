-- TrueNorth Mining Tracker: account data table.
-- Run once in Supabase: SQL Editor -> New query -> paste -> Run.

create table if not exists public.user_data (
  user_id uuid primary key references auth.users (id) on delete cascade,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.user_data enable row level security;

-- Each signed-in person can only see and change their own row.
drop policy if exists "read own data" on public.user_data;
create policy "read own data" on public.user_data
  for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "insert own data" on public.user_data;
create policy "insert own data" on public.user_data
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "update own data" on public.user_data;
create policy "update own data" on public.user_data
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "delete own data" on public.user_data;
create policy "delete own data" on public.user_data
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- Signed-out visitors get nothing; signed-in users get access governed by the rules above.
revoke all on public.user_data from anon;
grant select, insert, update, delete on public.user_data to authenticated;
