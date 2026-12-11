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
-- Every function body below is a plain '...' string literal (internal
-- single quotes doubled, e.g. ''INSERT'') rather than $$...$$ or a named
-- $tag$...$tag$ dollar-quote. Some SQL editors' client-side parsers do not
-- reliably track dollar-quote boundaries across a multi-statement script,
-- which surfaces as either a misleading "syntax error near $$;" or an
-- "unterminated dollar-quoted string" that swallows everything after it.
-- Plain string literals have no such ambiguity in any SQL client.
--
-- What this fixes:
--   1. Tables/columns the client code (api.js) already depends on but that
--      were never migrated: subjects, notebooks.subject_id,
--      notes.is_public. Without these, Subjects/Public-sharing are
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

-- Roadmaps were removed from the app; drop the table and everything in it.
drop table if exists public.roadmaps cascade;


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
as '
  select id from public.profiles where email = p_email limit 1;
';

revoke all on function public.find_user_id_by_email(text) from public;
grant execute on function public.find_user_id_by_email(text) to authenticated;

-- Returns a note's collaborators with their email already attached, but
-- only to a caller who is the note's owner or one of its collaborators.
create or replace function public.get_note_collaborators(p_note_id uuid)
returns table (id uuid, note_id uuid, user_id uuid, role text, created_at timestamptz, email text)
language plpgsql
security definer
set search_path = public
as '
begin
  if not (public.is_note_owner(p_note_id, auth.uid()) or public.is_note_collaborator(p_note_id, auth.uid())) then
    raise exception ''not authorized'';
  end if;

  return query
    select nc.id, nc.note_id, nc.user_id, nc.role, nc.created_at, p.email
    from public.note_collaborators nc
    join public.profiles p on p.id = nc.user_id
    where nc.note_id = p_note_id
    order by nc.created_at asc;
end;
';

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
as '
declare
  i integer;
begin
  for i in 1..coalesce(array_length(p_block_ids, 1), 0) loop
    update public.blocks
    set order_index = i - 1, updated_at = timezone(''utc''::text, now())
    where id = p_block_ids[i] and note_id = p_note_id;
  end loop;
end;
';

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
as '
begin
  if tg_op = ''INSERT'' then
    new.user_id := auth.uid();
  else
    new.user_id := old.user_id;
  end if;
  return new;
end;
';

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
as '
begin
  return split_part(object_name, ''/'', 1)::uuid;
exception when others then
  return null;
end;
';

create or replace function public.can_view_note_image(object_name text)
returns boolean
language plpgsql
security definer
set search_path = public
as '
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
';

create or replace function public.can_edit_note_image(object_name text)
returns boolean
language plpgsql
security definer
set search_path = public
as '
declare
  nid uuid := public.note_id_from_storage_path(object_name);
begin
  if nid is null then return false; end if;
  return public.is_note_owner(nid, auth.uid()) or public.is_note_editor(nid, auth.uid());
end;
';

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

do '
begin
  alter publication supabase_realtime add table public.blocks;
exception when others then
  raise notice ''public.blocks may already be in supabase_realtime: %'', sqlerrm;
end
';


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


-- ============================================================================
-- 11. notes.doc — holds the continuous-document editor's content (Tiptap /
--     ProseMirror JSON: prose nodes plus inline embed-reference nodes
--     pointing at rows in `blocks` by id). Additive only: existing notes get
--     an empty doc and keep rendering from `blocks` exactly as before until
--     the one-time migration script backfills this column and the client
--     cuts over. Safe to run more than once.
-- ============================================================================

alter table public.notes add column if not exists doc jsonb not null default '{}'::jsonb;


-- ============================================================================
-- 12. Realtime for note bodies. The continuous-document editor stores prose
--     in notes.doc and listens for UPDATEs on this note's row so two people
--     editing the same note see each other's changes. Without this the
--     subscription silently receives nothing. Safe to run more than once.
-- ============================================================================

do '
begin
  alter publication supabase_realtime add table public.notes;
exception when others then
  raise notice ''public.notes may already be in supabase_realtime: %'', sqlerrm;
end
';


-- ============================================================================
-- 13. Study features: Trash, pinned notes, review schedule, study activity.
--     - deleted_at on notes/notebooks: "Move to trash" sets it; Restore
--       clears it; items are only removed for good from the Trash screen
--       (or automatically after 30 days there).
--     - pinned: notes kept at the top of the navigator and home page.
--     - review_at / review_step: the home page's "Due for review" list
--       (spaced revisits: 1, 3, 7, 14, 30, 60 days).
--     - study_activity: one row per user per day with an edit count, for
--       the home page's streak and activity chart.
--     A trashed note is no longer readable through its public link.
--     The app keeps working before this runs; these features just stay off.
--     Safe to run more than once.
-- ============================================================================

alter table public.notes add column if not exists deleted_at timestamp with time zone;
alter table public.notes add column if not exists pinned boolean not null default false;
alter table public.notes add column if not exists review_at timestamp with time zone;
alter table public.notes add column if not exists review_step smallint not null default 0;
alter table public.notebooks add column if not exists deleted_at timestamp with time zone;

create index if not exists notes_user_deleted_idx on public.notes(user_id, deleted_at);
create index if not exists notes_user_review_idx on public.notes(user_id, review_at) where review_at is not null;
create index if not exists notebooks_user_deleted_idx on public.notebooks(user_id, deleted_at);

drop policy if exists "Public can view public notes" on public.notes;
create policy "Public can view public notes" on public.notes for select using (is_public = true and deleted_at is null);

drop policy if exists "Public can view public note blocks" on public.blocks;
create policy "Public can view public note blocks" on public.blocks for select using (
  exists (select 1 from public.notes n where n.id = blocks.note_id and n.is_public = true and n.deleted_at is null)
);

create table if not exists public.study_activity (
  user_id uuid references auth.users on delete cascade not null,
  day date not null,
  edits integer not null default 0,
  primary key (user_id, day)
);
alter table public.study_activity enable row level security;
drop policy if exists "Users can CRUD own study activity" on public.study_activity;
create policy "Users can CRUD own study activity" on public.study_activity for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- +1 edit for today (the caller's own day, passed in so it matches their timezone).
create or replace function public.bump_study_activity(p_day date)
returns void
language sql
security invoker
set search_path = public
as 'insert into public.study_activity (user_id, day, edits) values (auth.uid(), p_day, 1)
    on conflict (user_id, day) do update set edits = public.study_activity.edits + 1';
grant execute on function public.bump_study_activity(date) to authenticated;


-- ============================================================================
-- 14. Study receipts — the home page's daily "receipt" and the Vault that
--     keeps them month by month. Until this runs, receipts are saved in the
--     browser only. Safe to run more than once.
-- ============================================================================

create table if not exists public.receipts (
  id uuid default uuid_generate_v4() primary key,
  user_id uuid references auth.users on delete cascade not null,
  day date not null,
  number integer not null,
  items jsonb not null default '[]'::jsonb,
  note text not null default '',
  stats jsonb not null default '{}'::jsonb,
  printed_at timestamp with time zone default timezone('utc'::text, now()) not null
);
alter table public.receipts enable row level security;
drop policy if exists "Users can CRUD own receipts" on public.receipts;
create policy "Users can CRUD own receipts" on public.receipts for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create index if not exists receipts_user_printed_idx on public.receipts(user_id, printed_at desc);


-- ============================================================================
-- 15. notes: ownership and sharing columns are owner-only.
--     The "Editors can update notes" policy lets an editor update the row
--     but cannot restrict which columns change, so an editor could set
--     user_id to themselves (taking the note) or is_public = true
--     (publishing it). This trigger keeps those columns as they were unless
--     the caller owns the note. user_id never changes for a signed-in
--     caller. Calls with no signed-in user (SQL editor, service role) are
--     left alone. Safe to run more than once.
-- ============================================================================

create or replace function public.notes_lock_owner_columns()
returns trigger
language plpgsql
security definer
set search_path = public
as '
begin
  if auth.uid() is null then
    return new;
  end if;
  new.user_id := old.user_id;
  if auth.uid() <> old.user_id then
    new.is_public := old.is_public;
    new.notebook_id := old.notebook_id;
    new.deleted_at := old.deleted_at;
  end if;
  return new;
end;
';

drop trigger if exists notes_lock_owner_columns on public.notes;
create trigger notes_lock_owner_columns
  before update on public.notes
  for each row execute procedure public.notes_lock_owner_columns();


-- ============================================================================
-- 15. Daily challenges — one DSA problem and one system-design MCQ a day,
--     served from the app's bundled question sets. One row per (day, kind);
--     the roadmap position is derived from which challenge ids have rows.
--     Until this runs, the log is kept in this browser's localStorage.
-- ============================================================================
create table if not exists public.daily_challenges (
  user_id uuid references auth.users on delete cascade not null,
  day date not null,
  kind text not null check (kind in ('dsa', 'sys')),
  challenge_id text not null,
  status text not null default 'served' check (status in ('served', 'started', 'done')),
  note_id uuid references public.notes(id) on delete set null,
  answer integer,
  correct boolean,
  updated_at timestamp with time zone default timezone('utc'::text, now()) not null,
  primary key (user_id, day, kind)
);
alter table public.daily_challenges enable row level security;
drop policy if exists "Users can CRUD own daily challenges" on public.daily_challenges;
create policy "Users can CRUD own daily challenges" on public.daily_challenges for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
