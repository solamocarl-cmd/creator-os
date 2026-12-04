-- Creator OS 2.0 cloud sync schema for Supabase.
-- Run once in the Supabase SQL editor (Dashboard > SQL > New query). Safe to run again.
--
-- Design (from the architecture review):
-- * One row per app record, owned by the signed-in user. Row-level security means a user
--   can only ever read or write their own rows; the anon key alone can read nothing.
-- * The server sets updated_at, so devices pull changes by server time, not device clocks.
-- * Deletes are tombstones (deleted = true) so other devices learn about them.
-- * Media lives in a private Storage bucket under <user id>/..., enforced by policies.
-- * Render jobs, timeline versions and frame rates stay inside the record JSON exactly as
--   the app stores them (versions are immutable and hashed; rates are fractions).

create table if not exists public.records (
  owner_id   uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  store      text        not null check (store in (
               'projects', 'assets', 'analyses', 'dna', 'blueprints', 'suggestions', 'feedback',
               'timelines', 'timelineVersions', 'renders', 'transcripts', 'ai')),
  id         text        not null check (length(id) between 1 and 200),
  data       jsonb       not null,
  deleted    boolean     not null default false,
  device_id  text,
  updated_at timestamptz not null default now(),
  primary key (owner_id, store, id)
);

create index if not exists records_owner_updated on public.records (owner_id, updated_at);

-- Server time for every write, and the owner can never be changed.
create or replace function public.records_touch() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  new.updated_at := clock_timestamp();
  if tg_op = 'UPDATE' and new.owner_id <> old.owner_id then
    raise exception 'owner_id cannot change';
  end if;
  return new;
end $$;

drop trigger if exists records_touch on public.records;
create trigger records_touch before insert or update on public.records
  for each row execute function public.records_touch();

-- Timeline versions are immutable once written (only deletion is allowed).
create or replace function public.records_versions_immutable() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if old.store = 'timelineVersions' and not new.deleted and old.data <> new.data then
    raise exception 'timeline versions are immutable';
  end if;
  return new;
end $$;

drop trigger if exists records_versions_immutable on public.records;
create trigger records_versions_immutable before update on public.records
  for each row execute function public.records_versions_immutable();

alter table public.records enable row level security;

drop policy if exists records_select on public.records;
drop policy if exists records_insert on public.records;
drop policy if exists records_update on public.records;
drop policy if exists records_delete on public.records;
create policy records_select on public.records for select to authenticated using (owner_id = (select auth.uid()));
create policy records_insert on public.records for insert to authenticated with check (owner_id = (select auth.uid()));
create policy records_update on public.records for update to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy records_delete on public.records for delete to authenticated using (owner_id = (select auth.uid()));

revoke all on public.records from anon;
grant select, insert, update, delete on public.records to authenticated;

-- Private media bucket. Paths are <user id>/<blob id>.
insert into storage.buckets (id, name, public)
values ('media', 'media', false)
on conflict (id) do nothing;

drop policy if exists media_select on storage.objects;
drop policy if exists media_insert on storage.objects;
drop policy if exists media_update on storage.objects;
drop policy if exists media_delete on storage.objects;
create policy media_select on storage.objects for select to authenticated
  using (bucket_id = 'media' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy media_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'media' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy media_update on storage.objects for update to authenticated
  using (bucket_id = 'media' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy media_delete on storage.objects for delete to authenticated
  using (bucket_id = 'media' and (storage.foldername(name))[1] = (select auth.uid())::text);
