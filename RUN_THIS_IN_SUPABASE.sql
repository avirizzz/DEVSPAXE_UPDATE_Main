-- ============================================================================
-- COPY THIS ENTIRE FILE -> Supabase Dashboard -> SQL Editor -> paste -> Run.
-- One paste, one click. Nothing else needed.
--
-- Assumes your project already has the original supabase/schema.sql and
-- supabase/add_collaborators.sql applied (i.e. this is your existing,
-- already-running DEVSPAXE project). Every statement below is safe to
-- run more than once if you're ever unsure whether it already ran.
--
-- This is a straight copy of supabase/schema_fixes.sql -- kept in sync,
-- just placed at the repo root so it's the obvious thing to grab.
-- ============================================================================

-- ============================================================================
-- DEVSPAXE -- schema_fixes.sql
--
-- Run this AFTER schema.sql and add_collaborators.sql, in the Supabase SQL
-- Editor, on both existing and fresh projects. It is safe to re-run (every
-- statement is idempotent: `if not exists`, `drop policy if exists`, etc).
--
-- Every function body below uses a UNIQUE dollar-quote tag (e.g.
-- $reorder_blocks$ instead of a bare $$). A bare $$ repeated across many
-- functions in one script is a known source of "syntax error near $$;"
-- in some SQL editors/clients if any earlier quote boundary is
-- misread -- unique tags make that class of error structurally
-- impossible, regardless of client quirks.
--
-- What this fixes:
--   1. Tables/columns the client code (api.js) already depends on but that
--      were never migrated: subjects, roadmaps, notebooks.subject_id,
--      notes.is_public. Without these, Subjects/Roadmaps/Public-sharing are
--      silently broken on any project built from schema.sql alone.
--   2. Public sharing RLS: anon SELECT on notes/blocks where is_public=true
--      (previously no such policy existed -- /share/:id always 403'd), plus
--      narrow, opt-in visibility of the sharing user's profile email.
--   3. profiles RLS: reverts the "any authenticated user can read every
--      profile" policy from add_collaborators.sql (a full email-dump) back
--      to own-row-only, now that collaborator lookups go through the
--      security-definer RPCs below instead.
--   4. find_user_id_by_email / get_note_collaborators: RPCs that let the
--      client add a collaborator by email and display collaborator emails
--      without widening the profiles table's SELECT policy.
--   5. reorder_blocks: one atomic RPC instead of N sequential client-side
--      UPDATEs (a failure partway no longer corrupts block ordering).
--   6. blocks.user_id is now server-enforced (trigger) instead of trusting
--      whatever the client sends on insert/update.
--   7. Collaborator visibility of the parent notebook (needed so a shared
--      note's notebook title can be displayed to the collaborator).
--   8. note-images storage bucket made private + path-scoped RLS, replacing
--      the previous "any uploaded image is world-readable regardless of the
--      note's privacy toggle" behavior.
--   9. public.blocks added to the supabase_realtime publication (realtime
--      subscriptions silently do nothing without this).
--  10. Indexes: none of the app's actual access patterns were indexed.
--      Foreign keys do NOT get an automatic index in Postgres, and this
--      matters more than usual here because every notes/blocks RLS policy
--      calls is_note_collaborator()/is_note_owner() per row -- on an
--      unindexed table that's a seq scan running a subquery for every row,
--      on every request, that gets worse as data grows rather than staying
--      flat.
-- ============================================================================


-- ============================================================================
-- 1. Missing tables & columns
-- ============================================================================

create table if not exists public.subjects (
  id uuid default uuid_generate_v4() primary key,
  user_id uuid references auth.users on delete cascade not null,
  title text not null,
  created_at timestamp with time zone default timezone('utc'::text, now()) not null
);
alter table public.subjects enable row level security;
drop policy if exists "Users can CRUD own subjects" on public.subjects;
create policy "Users can CRUD own subjects" on public.subjects for all using (auth.uid() = user_id);
create index if not exists subjects_user_id_idx on public.subjects(user_id);

alter table public.notebooks add column if not exists subject_id uuid references public.subjects(id) on delete set null;
create index if not exists notebooks_subject_id_idx on public.notebooks(subject_id);

alter table public.notes add column if not exists is_public boolean not null default false;

create table if not exists public.roadmaps (
  id uuid default uuid_generate_v4() primary key,
  user_id uuid references auth.users on delete cascade not null,
  subject_id uuid references public.subjects(id) on delete set null,
  notebook_id uuid references public.notebooks(id) on delete set null,
  title text not null,
  nodes jsonb not null default '[]'::jsonb,
  edges jsonb not null default '[]'::jsonb,
  created_at timestamp with time zone default timezone('utc'::text, now()) not null,
  updated_at timestamp with time zone default timezone('utc'::text, now()) not null
);
alter table public.roadmaps enable row level security;
drop policy if exists "Users can CRUD own roadmaps" on public.roadmaps;
create policy "Users can CRUD own roadmaps" on public.roadmaps for all using (auth.uid() = user_id);
create index if not exists roadmaps_user_id_idx on public.roadmaps(user_id);
create index if not exists roadmaps_notebook_id_idx on public.roadmaps(notebook_id);


-- ============================================================================
-- 2. Public sharing: anon can read a note (and its blocks) once is_public
--    is set, and can see the owner's email for attribution.
-- ============================================================================

drop policy if exists "Public can view public notes" on public.notes;
create policy "Public can view public notes" on public.notes for select using (is_public = true);

drop policy if exists "Public can view public note blocks" on public.blocks;
create policy "Public can view public note blocks" on public.blocks for select using (
  exists (select 1 from public.notes n where n.id = blocks.note_id and n.is_public = true)
);

drop policy if exists "Public note owner profile is visible" on public.profiles;
create policy "Public note owner profile is visible" on public.profiles for select using (
  exists (select 1 from public.notes n where n.user_id = profiles.id and n.is_public = true)
);


-- ============================================================================
-- 3. profiles: revert the blanket "authenticated users can read every
--    profile" policy. Collaborator email lookups now go through the RPCs
--    in section 4, which are scoped to a specific note/email rather than
--    exposing the whole table.
-- ============================================================================

drop policy if exists "Authenticated users can view profiles" on public.profiles;
drop policy if exists "Users can view own profile" on public.profiles;
create policy "Users can view own profile" on public.profiles for select using (auth.uid() = id);


-- ============================================================================
-- 4. Collaborator RPCs (security definer, narrowly scoped)
-- ============================================================================

-- Returns a single user id for an exact email match, or null. This is the
-- same "we'll tell you if an account exists for this address" trade-off
-- most products make for invite-by-email; it never exposes the table.
create or replace function public.find_user_id_by_email(p_email text)
returns uuid
language sql
security definer
set search_path = public
as $find_user_id_by_email$
  select id from public.profiles where email = p_email limit 1;
$find_user_id_by_email$;

revoke all on function public.find_user_id_by_email(text) from public;
grant execute on function public.find_user_id_by_email(text) to authenticated;

-- Returns a note's collaborators with their email already attached, but
-- only to a caller who is the note's owner or one of its collaborators.
create or replace function public.get_note_collaborators(p_note_id uuid)
returns table (id uuid, note_id uuid, user_id uuid, role text, created_at timestamptz, email text)
language plpgsql
security definer
set search_path = public
as $get_note_collaborators$
begin
  if not (public.is_note_owner(p_note_id, auth.uid()) or public.is_note_collaborator(p_note_id, auth.uid())) then
    raise exception 'not authorized';
  end if;

  return query
    select nc.id, nc.note_id, nc.user_id, nc.role, nc.created_at, p.email
    from public.note_collaborators nc
    join public.profiles p on p.id = nc.user_id
    where nc.note_id = p_note_id
    order by nc.created_at asc;
end;
$get_note_collaborators$;

revoke all on function public.get_note_collaborators(uuid) from public;
grant execute on function public.get_note_collaborators(uuid) to authenticated;


-- ============================================================================
-- 5. Atomic block reordering (one round-trip, one transaction)
-- ============================================================================

-- security invoker: keep RLS in force -- only an owner/editor of this note
-- can reorder it (this just moves the per-row UPDATE checks server-side).
create or replace function public.reorder_blocks(p_note_id uuid, p_block_ids uuid[])
returns void
language plpgsql
security invoker
set search_path = public
as $reorder_blocks$
declare
  i integer;
begin
  for i in 1..coalesce(array_length(p_block_ids, 1), 0) loop
    update public.blocks
    set order_index = i - 1, updated_at = timezone('utc'::text, now())
    where id = p_block_ids[i] and note_id = p_note_id;
  end loop;
end;
$reorder_blocks$;

revoke all on function public.reorder_blocks(uuid, uuid[]) from public;
grant execute on function public.reorder_blocks(uuid, uuid[]) to authenticated;


-- ============================================================================
-- 6. blocks.user_id is server-enforced, not client-trusted
-- ============================================================================

create or replace function public.blocks_lock_user_id()
returns trigger
language plpgsql
security definer
set search_path = public
as $blocks_lock_user_id$
begin
  if tg_op = 'INSERT' then
    new.user_id := auth.uid();
  else
    new.user_id := old.user_id;
  end if;
  return new;
end;
$blocks_lock_user_id$;

drop trigger if exists blocks_lock_user_id on public.blocks;
create trigger blocks_lock_user_id
  before insert or update on public.blocks
  for each row execute procedure public.blocks_lock_user_id();


-- ============================================================================
-- 7. Collaborators can see the parent notebook's title
-- ============================================================================

drop policy if exists "Collaborators can view parent notebooks" on public.notebooks;
create policy "Collaborators can view parent notebooks" on public.notebooks for select using (
  exists (
    select 1 from public.notes n
    where n.notebook_id = notebooks.id and public.is_note_collaborator(n.id, auth.uid())
  )
);


-- ============================================================================
-- 8. note-images: private bucket, path-scoped access
--
--    Images are now uploaded to "<note_id>/<filename>" (see ImageBlock.jsx).
--    Access follows the same rules as the note itself: owner, collaborator,
--    or -- for a public note -- anyone. Old rows uploaded before this fix are
--    flat "<filename>" paths with no note_id prefix; ImageBlock.jsx recovers
--    the path from the legacy public URL on first render so existing images
--    don't just break, but they do need the client-side fix deployed to
--    become visible again (expected -- the bucket is now private).
-- ============================================================================

insert into storage.buckets (id, name, public)
values ('note-images', 'note-images', false)
on conflict (id) do update set public = false;

create or replace function public.note_id_from_storage_path(object_name text)
returns uuid
language plpgsql
immutable
as $note_id_from_storage_path$
begin
  return split_part(object_name, '/', 1)::uuid;
exception when others then
  return null;
end;
$note_id_from_storage_path$;

create or replace function public.can_view_note_image(object_name text)
returns boolean
language plpgsql
security definer
set search_path = public
as $can_view_note_image$
declare
  nid uuid := public.note_id_from_storage_path(object_name);
begin
  if nid is null then return false; end if;
  return exists (
    select 1 from public.notes n
    where n.id = nid
      and (n.user_id = auth.uid() or n.is_public = true or public.is_note_collaborator(nid, auth.uid()))
  );
end;
$can_view_note_image$;

create or replace function public.can_edit_note_image(object_name text)
returns boolean
language plpgsql
security definer
set search_path = public
as $can_edit_note_image$
declare
  nid uuid := public.note_id_from_storage_path(object_name);
begin
  if nid is null then return false; end if;
  return public.is_note_owner(nid, auth.uid()) or public.is_note_editor(nid, auth.uid());
end;
$can_edit_note_image$;

drop policy if exists "Note image read access" on storage.objects;
create policy "Note image read access" on storage.objects for select using (
  bucket_id = 'note-images' and public.can_view_note_image(name)
);

drop policy if exists "Note image upload access" on storage.objects;
create policy "Note image upload access" on storage.objects for insert with check (
  bucket_id = 'note-images' and public.can_edit_note_image(name)
);

drop policy if exists "Note image delete access" on storage.objects;
create policy "Note image delete access" on storage.objects for delete using (
  bucket_id = 'note-images' and public.can_edit_note_image(name)
);


-- ============================================================================
-- 9. Realtime: without this, postgres_changes subscriptions (live
--    collaboration in NoteEditor.jsx) silently receive nothing.
-- ============================================================================

do $migrate_realtime$
begin
  alter publication supabase_realtime add table public.blocks;
exception when others then
  raise notice 'public.blocks may already be in supabase_realtime: %', sqlerrm;
end $migrate_realtime$;


-- ============================================================================
-- 10. Indexes on the pre-existing core tables (schema.sql / add_collaborators.sql
--     created none). Every one of these backs either a foreign key the app
--     filters on directly (api.js: .eq('notebook_id', ...), .eq('note_id', ...)
--     etc) or a column the RLS helper functions above join/filter through on
--     every single row check.
-- ============================================================================

create index if not exists notebooks_user_id_idx on public.notebooks(user_id);

create index if not exists notes_notebook_id_idx on public.notes(notebook_id);
create index if not exists notes_user_id_idx on public.notes(user_id);
-- Partial index: only public notes need to be found this way (anon SELECT
-- in section 2 above), and most notes aren't public.
create index if not exists notes_is_public_idx on public.notes(id) where is_public = true;

create index if not exists blocks_note_id_order_idx on public.blocks(note_id, order_index);
create index if not exists blocks_user_id_idx on public.blocks(user_id);

create index if not exists note_collaborators_user_id_idx on public.note_collaborators(user_id);
-- note_collaborators already has a unique(note_id, user_id) constraint,
-- which Postgres backs with a composite btree index usable for
-- "where note_id = X" alone (leftmost-prefix) -- no separate note_id index
-- needed.
