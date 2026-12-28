-- TapRide UMY: Shared Real-Time Database Schema for Supabase
-- Run this script once in the Supabase SQL Editor to enable 3-role sync
-- across Admin Web, Petugas Pos (Satpam), and Mahasiswa.

create table if not exists public.tapride_app_state (
  id text primary key,
  state jsonb not null,
  updated_at bigint not null default 0,
  synced_at timestamptz not null default now()
);

-- Enable Row Level Security (RLS)
alter table public.tapride_app_state enable row level security;

-- Allow read access for Supabase Realtime subscriptions and clients
-- Writes are performed server-side through /api/state using SUPABASE_SERVICE_ROLE_KEY.
drop policy if exists "tapride_state_select_public" on public.tapride_app_state;
create policy "tapride_state_select_public"
  on public.tapride_app_state
  for select
  to anon, authenticated
  using (true);

-- Enable Realtime publication safely (idempotent)
do $$
begin
  alter publication supabase_realtime add table public.tapride_app_state;
exception
  when duplicate_object then null;
  when undefined_object then null;
end $$;
