-- Run this once in the Supabase SQL Editor (it can be run again safely).
-- Holds the default layout and setup that every visitor gets. Everyone can read it;
-- only the signed-in owner can change it.

create table if not exists public.site_config (
  key        text primary key,
  value      jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.site_config enable row level security;

drop policy if exists "anyone can read site_config" on public.site_config;
create policy "anyone can read site_config" on public.site_config
  for select to anon, authenticated using (true);

drop policy if exists "owner can add site_config" on public.site_config;
create policy "owner can add site_config" on public.site_config
  for insert to authenticated
  with check (lower((select auth.jwt() ->> 'email')) = 'showdesktop@gmail.com');

drop policy if exists "owner can change site_config" on public.site_config;
create policy "owner can change site_config" on public.site_config
  for update to authenticated
  using      (lower((select auth.jwt() ->> 'email')) = 'showdesktop@gmail.com')
  with check (lower((select auth.jwt() ->> 'email')) = 'showdesktop@gmail.com');

drop policy if exists "owner can delete site_config" on public.site_config;
create policy "owner can delete site_config" on public.site_config
  for delete to authenticated
  using (lower((select auth.jwt() ->> 'email')) = 'showdesktop@gmail.com');

revoke all on public.site_config from anon, authenticated;
grant select on public.site_config to anon, authenticated;
grant insert, update, delete on public.site_config to authenticated;
