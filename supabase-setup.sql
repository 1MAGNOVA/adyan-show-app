-- Run this once in Supabase Dashboard -> SQL Editor -> New query -> Run.

-- 1) Shared show state table (persists current state + enables Realtime)
create table if not exists public.show_state (
  id text primary key,
  state jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.show_state enable row level security;

drop policy if exists "adyan_show_state_read" on public.show_state;
create policy "adyan_show_state_read"
  on public.show_state for select
  using (true);

drop policy if exists "adyan_show_state_insert" on public.show_state;
create policy "adyan_show_state_insert"
  on public.show_state for insert
  with check (true);

drop policy if exists "adyan_show_state_update" on public.show_state;
create policy "adyan_show_state_update"
  on public.show_state for update
  using (true)
  with check (true);

-- Enable Realtime for the table
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'show_state'
  ) then
    alter publication supabase_realtime add table public.show_state;
  end if;
end $$;

-- 2) Public storage bucket for uploaded pictures
insert into storage.buckets (id, name, public)
values ('show-images', 'show-images', true)
on conflict (id) do update set public = true;

drop policy if exists "adyan_show_images_read" on storage.objects;
create policy "adyan_show_images_read"
  on storage.objects for select
  using (bucket_id = 'show-images');

drop policy if exists "adyan_show_images_insert" on storage.objects;
create policy "adyan_show_images_insert"
  on storage.objects for insert
  with check (bucket_id = 'show-images');

drop policy if exists "adyan_show_images_update" on storage.objects;
create policy "adyan_show_images_update"
  on storage.objects for update
  using (bucket_id = 'show-images')
  with check (bucket_id = 'show-images');

drop policy if exists "adyan_show_images_delete" on storage.objects;
create policy "adyan_show_images_delete"
  on storage.objects for delete
  using (bucket_id = 'show-images');
