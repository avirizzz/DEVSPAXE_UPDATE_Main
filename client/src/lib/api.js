import { supabase } from './supabase';
import { copyNote as copyNoteWith, noteFill } from './noteCopy';

// Trash, pins, review and study activity need section 13 of RUN_THIS_IN_SUPABASE.sql;
// until it has run, these features are quietly turned off.
const MISSING = new Set(['42703', '42P01', 'PGRST204', 'PGRST205', 'PGRST200']);
let featuresPromise = null;
export function getFeatures() {
  if (!featuresPromise) {
    featuresPromise = Promise.all([
      supabase.from('notes').select('deleted_at, pinned, review_at, review_step').limit(1),
      supabase.from('study_activity').select('day').limit(1),
    ]).then(([cols, act]) => {
      // a network hiccup isn't "missing": don't remember it, ask again next time
      if ((cols.error && !MISSING.has(cols.error.code)) || (act.error && !MISSING.has(act.error.code))) featuresPromise = null;
      return { study: !cols.error, activity: !act.error };
    }, () => { featuresPromise = null; return { study: false, activity: false }; });
  }
  return featuresPromise;
}
// Leave out trashed rows (when Trash exists).
const live = async (query) => ((await getFeatures()).study ? query.is('deleted_at', null) : query);

// Deleting: always collect (or move) first, then delete rows, then delete files,
// so a failure part-way never loses anything that was meant to be kept.
const chunks = (arr, size = 100) => {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
};

async function currentUserId() {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('Not signed in');
  return user.id;
}

// Every row of a query, a page at a time (PostgREST caps one response at 1000 rows).
// `make` builds a fresh query each time; it should be ordered so pages don't shift.
const PAGE = 1000;
async function selectAll(make) {
  const rows = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await make().range(from, from + PAGE - 1);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < PAGE) return rows;
  }
}

// Storage paths of the image blocks in these notes. Throws on a read error so the
// caller stops before deleting the rows (after that the paths can't be found).
async function imagePathsOf(noteIds) {
  const paths = [];
  for (const part of chunks(noteIds)) {
    const rows = await selectAll(() => supabase.from('blocks').select('id, content').in('note_id', part).eq('type', 'image').order('id'));
    for (const b of rows) if (b.content?.path) paths.push(b.content.path);
  }
  return paths;
}

// Best effort: a file left behind costs storage, never data.
async function removeImages(paths) {
  for (const part of chunks(paths)) {
    try {
      const { error } = await supabase.storage.from('note-images').remove(part);
      if (error) console.warn('Image cleanup failed:', error);
    } catch (err) { console.warn('Image cleanup failed:', err); }
  }
}

async function noteIdsIn(notebookIds) {
  const ids = [];
  for (const part of chunks(notebookIds)) {
    const rows = await selectAll(() => supabase.from('notes').select('id').in('notebook_id', part).order('id'));
    ids.push(...rows.map((n) => n.id));
  }
  return ids;
}

// Subjects
export async function getSubjects() {
  const { data, error } = await supabase
    .from('subjects')
    .select('*')
    .order('created_at', { ascending: true });
  if (error) {
    if (error.code === '42P01') return []; // Table doesn't exist
    console.error('Error fetching subjects:', error);
    return [];
  }
  return data;
}

export async function createSubject(title) {
  const { data: { user } } = await supabase.auth.getUser();
  const { data, error } = await supabase
    .from('subjects')
    .insert({ title, user_id: user.id })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function renameSubject(id, title) {
  const { data, error } = await supabase
    .from('subjects')
    .update({ title })
    .eq('id', id)
    .select()
    .single();
  if (error) throw error;
  return data;
}

// Deletes the subject only; its notebooks stay, uncategorised (subject_id is `on delete set null`).
export async function deleteSubject(id) {
  const uid = await currentUserId();
  const { data, error } = await supabase
    .from('subjects')
    .delete()
    .eq('id', id)
    .eq('user_id', uid)
    .select('id');
  if (error) throw error;
  if (!data?.length) throw new Error('Subject not found or not yours');
}

// Deletes the subject and every notebook of yours in it (trashed ones too), with their notes and images.
export async function deleteSubjectWithContents(id) {
  const uid = await currentUserId();
  const own = await supabase.from('subjects').select('id').eq('id', id).eq('user_id', uid).limit(1);
  if (own.error) throw own.error;
  if (!own.data?.length) throw new Error('Subject not found or not yours');
  const notebookIds = (await selectAll(() => supabase.from('notebooks').select('id').eq('subject_id', id).eq('user_id', uid).order('id'))).map((nb) => nb.id);
  const paths = await imagePathsOf(await noteIdsIn(notebookIds));
  // one statement, so all or nothing; the cascade removes their notes and blocks
  const nbRes = await supabase.from('notebooks').delete().eq('subject_id', id).eq('user_id', uid);
  if (nbRes.error) throw nbRes.error;
  await deleteSubject(id);
  await removeImages(paths);
}

// Notebooks
export async function getNotebooks() {
  const { data, error } = await live(supabase
    .from('notebooks')
    .select('*')
    .order('created_at', { ascending: true }));
  if (error) throw error;
  return data;
}

export async function createNotebook(title, subjectId = null) {
  const { data: { user } } = await supabase.auth.getUser();
  const insertData = { title, user_id: user.id };
  if (subjectId) insertData.subject_id = subjectId;
  const { data, error } = await supabase
    .from('notebooks')
    .insert(insertData)
    .select()
    .single();
  if (error) {
    if (error.code === 'PGRST204') {
      // Column 'subject_id' doesn't exist yet, fallback
      delete insertData.subject_id;
      const fallback = await supabase.from('notebooks').insert(insertData).select().single();
      if (fallback.error) throw fallback.error;
      return fallback.data;
    }
    throw error;
  }
  return data;
}

export async function renameNotebook(id, title) {
  const { data, error } = await supabase
    .from('notebooks')
    .update({ title })
    .eq('id', id)
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function moveNotebook(id, subjectId) {
  const { data, error } = await supabase
    .from('notebooks')
    .update({ subject_id: subjectId })
    .eq('id', id)
    .select()
    .single();
  if (error) throw error;
  return data;
}

// Several notebooks into one subject in a single update (all or nothing).
// → the rows that moved.
export async function moveNotebooks(ids, subjectId) {
  if (!Array.isArray(ids) || !ids.length) return [];
  const { data, error } = await supabase
    .from('notebooks')
    .update({ subject_id: subjectId })
    .in('id', ids)
    .select('id');
  if (error) throw error;
  return data || [];
}

// Notes
export async function getNotes(notebookId) {
  const { data, error } = await live(supabase
    .from('notes')
    .select('*')
    .eq('notebook_id', notebookId)
    .order('created_at', { ascending: true }));
  if (error) throw error;
  return data;
}

// Note metadata by id alone: works for a note opened via "Shared With Me", whose notebook may belong to another user.
export async function getNoteMeta(noteId) {
  const { data, error } = await supabase
    .from('notes')
    .select('*, notebooks(title)')
    .eq('id', noteId)
    .single();
  if (error) throw error;
  return data;
}

export async function updateNoteDoc(noteId, doc) {
  const { error } = await supabase
    .from('notes')
    .update({ doc, updated_at: new Date().toISOString() })
    .eq('id', noteId);
  if (error) throw error;
}

export async function createNote(notebookId, title = 'Untitled Note') {
  const { data: { user } } = await supabase.auth.getUser();
  const { data, error } = await supabase
    .from('notes')
    .insert({ notebook_id: notebookId, user_id: user.id, title })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export const renameNote = async (id, title) => {
  const { data, error } = await supabase
    .from('notes')
    .update({ title, updated_at: new Date().toISOString() })
    .eq('id', id)
    .select()
    .single();
  if (error) throw error;
  return data;
};

export const toggleNotePrivacy = async (id, isPublic) => {
  const { data, error } = await supabase
    .from('notes')
    .update({ is_public: isPublic, updated_at: new Date().toISOString() })
    .eq('id', id)
    .select()
    .single();
  if (error) throw error;
  return data;
};

export const deleteNote = async (id) => {
  const { error } = await supabase
    .from('notes')
    .delete()
    .eq('id', id);
  if (error) throw error;
};

export async function moveNote(noteId, newNotebookId) {
  const { data, error } = await supabase
    .from('notes')
    .update({ notebook_id: newNotebookId, updated_at: new Date().toISOString() })
    .eq('id', noteId)
    .select()
    .single();
  if (error) throw error;
  return data;
}

// Several notes into one notebook in a single update, so it is all or nothing.
// → the rows that moved (RLS skips any this user can't change).
export async function moveNotes(noteIds, newNotebookId) {
  if (!Array.isArray(noteIds) || !noteIds.length) return [];
  const { data, error } = await supabase
    .from('notes')
    .update({ notebook_id: newNotebookId, updated_at: new Date().toISOString() })
    .in('id', noteIds)
    .select('id');
  if (error) throw error;
  return data || [];
}

// A copy of a note in `notebookId`: its doc, and its embedded blocks and
// images cloned so the two never share a row or a file (see noteCopy.js).
// Rolled back (deleteNote, not deleteNoteForever) when any part fails.
export function copyNote(sourceId, notebookId, title) {
  const images = () => supabase.storage.from('note-images');
  return copyNoteWith({
    getNoteMeta, getBlocks, getBlock, createNote, createBlock, updateNoteDoc, deleteNote,
    copyImage: async (from, to) => { const { error } = await images().copy(from, to); if (error) throw error; },
    removeImages: async (paths) => { const { error } = await images().remove(paths); if (error) throw error; },
  }, sourceId, notebookId, title);
}

/** Map(noteId → { chars, embeds, hasBlocks }) for every live note of yours; worked out here, no text sent anywhere. */
export async function getNoteFill() {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return new Map();
  const [notesRes, blocksRes] = await Promise.all([
    live(supabase.from('notes').select('id, title, doc').eq('user_id', user.id)),
    supabase.from('blocks').select('note_id').eq('user_id', user.id),
  ]);
  if (notesRes.error) throw notesRes.error;
  if (blocksRes.error) throw blocksRes.error;
  return noteFill(notesRes.data, blocksRes.data, docText);
}

// Plain text of a note body (Tiptap JSON), for searching.
export function docText(node) {
  if (!node) return '';
  if (node.type === 'text') return node.text || '';
  if (node.type === 'internalLink') return node.attrs?.title || '';
  if (node.type === 'mathInline' || node.type === 'mathBlock') return node.attrs?.latex || '';
  const inner = (node.content || []).map(docText).join(node.type === 'doc' || node.type?.endsWith('List') ? '\n' : '');
  return node.type === 'paragraph' || node.type === 'heading' || node.type === 'listItem' ? `${inner}\n` : inner;
}

/**
 * Everything searchable about each of your notes — title, the words in the
 * body, and the text inside code/pseudocode blocks and block titles — in
 * one fetch, so a search box can filter as you type without a request per
 * keystroke.
 */
export async function getSearchIndex() {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return [];
  const [notesRes, blocksRes] = await Promise.all([
    live(supabase.from('notes').select('id, title, notebook_id, doc, updated_at').eq('user_id', user.id)),
    supabase.from('blocks').select('note_id, text:content->>text, html:content->>html, title:content->>title').eq('user_id', user.id),
  ]);
  if (notesRes.error) throw notesRes.error;
  if (blocksRes.error) throw blocksRes.error;
  const extra = new Map();
  (blocksRes.data || []).forEach((b) => {
    const html = b.html ? b.html.replace(/<[^>]+>/g, ' ') : '';
    const t = [b.title, b.text, html].filter(Boolean).join('\n');
    if (t) extra.set(b.note_id, `${extra.get(b.note_id) || ''}\n${t}`);
  });
  return (notesRes.data || []).map((n) => ({
    id: n.id,
    title: n.title,
    notebook_id: n.notebook_id,
    updated_at: n.updated_at,
    text: `${docText(n.doc)}\n${extra.get(n.id) || ''}`.replace(/[ \t]+/g, ' ').trim(),
  }));
}

/** Where `query` appears in a note's text, with a little context either side (or null). */
export function searchSnippet(text, query, radius = 40) {
  const q = query.trim().toLowerCase();
  if (!q || !text) return null;
  const i = text.toLowerCase().indexOf(q);
  if (i === -1) return null;
  const from = Math.max(0, i - radius), to = Math.min(text.length, i + q.length + radius);
  const flat = (s) => s.replace(/\s+/g, ' ');
  return {
    before: (from > 0 ? '…' : '') + flat(text.slice(from, i)).trimStart(),
    match: text.slice(i, i + q.length),
    after: flat(text.slice(i + q.length, to)).trimEnd() + (to < text.length ? '…' : ''),
  };
}

/** Notes whose title or text contains `query`, newest first. */
export const searchNotes = async (query) => {
  if (!query || !query.trim()) return [];
  const q = query.trim().toLowerCase();
  const index = await getSearchIndex();
  return index
    .filter((n) => (n.title || '').toLowerCase().includes(q) || n.text.toLowerCase().includes(q))
    .sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at));
};

// Blocks
export async function getBlocks(noteId) {
  const { data, error } = await supabase
    .from('blocks')
    .select('*')
    .eq('note_id', noteId)
    .order('order_index', { ascending: true });
  if (error) throw error;
  return data;
}

// A block by id, or null if missing or not visible to this user.
export async function getBlock(id) {
  const { data, error } = await supabase.from('blocks').select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  return data;
}

// Every note body, for cross-note features (graph links).
export async function getAllNoteDocs() {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return [];
  const { data, error } = await live(supabase.from('notes').select('id, doc').eq('user_id', user.id));
  if (error) throw error;
  return data;
}

export async function getAllBlocksForUser() {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return [];
  const { data, error } = await supabase
    .from('blocks')
    .select('id, note_id, type, content')
    .eq('user_id', user.id);
  if (error) throw error;
  return data;
}

export async function createBlock(noteId, type, orderIndex, content = {}, language = null) {
  const { data: { user } } = await supabase.auth.getUser();
  const { data, error } = await supabase
    .from('blocks')
    .insert({
      note_id: noteId,
      user_id: user.id,
      type,
      content,
      language,
      order_index: orderIndex
    })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function updateBlock(id, updates) {
  const { data, error } = await supabase
    .from('blocks')
    .update({ ...updates, updated_at: new Date().toISOString() })
    .eq('id', id)
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function deleteBlock(id) {
  const { error } = await supabase
    .from('blocks')
    .delete()
    .eq('id', id);
  if (error) throw error;
}

// One atomic server-side transaction (reorder_blocks in supabase/schema_fixes.sql).
export async function reorderBlocks(noteId, blockIds) {
  const { error } = await supabase.rpc('reorder_blocks', {
    p_note_id: noteId,
    p_block_ids: blockIds,
  });
  if (error) throw error;
}

// Public APIs (no authentication required)

export const getPublicNote = async (noteId) => {
  const { data, error } = await supabase
    .from('notes')
    .select('*, profiles(email)')
    .eq('id', noteId)
    .eq('is_public', true)
    .single();
  if (error) throw error;
  return data;
};

export const getPublicBlocks = async (noteId) => {
  const { data, error } = await supabase
    .from('blocks')
    .select('*')
    .eq('note_id', noteId)
    .order('order_index', { ascending: true });
  if (error) throw error;
  return data;
};

// Collaborators
// Security-definer RPC: the profiles RLS policy only lets users read their own row, so a direct join returns null profiles.
export async function getCollaborators(noteId) {
  const { data, error } = await supabase.rpc('get_note_collaborators', { p_note_id: noteId });
  if (error) {
    if (error.code === '42P01' || error.code === '42883') return []; // table/function not migrated yet
    throw error;
  }
  return (data || []).map(c => ({ ...c, profiles: { email: c.email } }));
}

export async function addCollaborator(noteId, email, role = 'viewer') {
  // Exact-email lookup via a security-definer RPC, so the profiles table is never readable in bulk.
  const { data: userId, error: lookupError } = await supabase.rpc('find_user_id_by_email', { p_email: email });
  if (lookupError) throw lookupError;
  if (!userId) throw new Error('User not found');

  const { error } = await supabase
    .from('note_collaborators')
    .insert({ note_id: noteId, user_id: userId, role });

  if (error) {
    if (error.code === '23505') throw new Error('User is already a collaborator');
    throw error;
  }

  // Re-fetch via the RPC to get the email back.
  const collabs = await getCollaborators(noteId);
  return collabs.find(c => c.user_id === userId) || null;
}

export async function removeCollaborator(noteId, userId) {
  const { error } = await supabase
    .from('note_collaborators')
    .delete()
    .eq('note_id', noteId)
    .eq('user_id', userId);
  if (error) throw error;
}

export async function updateCollaboratorRole(noteId, userId, role) {
  const { data, error } = await supabase
    .from('note_collaborators')
    .update({ role })
    .eq('note_id', noteId)
    .eq('user_id', userId)
    .select('*, profiles(email)')
    .single();
  if (error) throw error;
  return data;
}

export async function getSharedNotes() {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return [];
  
  // Fetch notes where user is a collaborator
  const { data, error } = await supabase
    .from('note_collaborators')
    .select('note_id, role, notes(*, notebooks(title))')
    .eq('user_id', user.id)
    .order('created_at', { ascending: false });
    
  if (error) {
    if (error.code === '42P01') return [];
    throw error;
  }
  
  // Flatten data (a note its owner moved to the trash isn't listed)
  return data.filter((item) => item.notes && !item.notes.deleted_at).map(item => ({
    ...item.notes,
    collaborator_role: item.role
  }));
}

// All notes (light): titles and dates
export async function getAllNotesLite() {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return [];
  const { study } = await getFeatures();
  const cols = `id, title, notebook_id, created_at, updated_at${study ? ', pinned, review_at, review_step' : ''}`;
  const { data, error } = await live(supabase.from('notes').select(cols).eq('user_id', user.id).order('updated_at', { ascending: false }));
  if (error) throw error;
  return data || [];
}

// Trash: only stamps deleted_at. A notebook and its notes share one timestamp so restoring the notebook brings back exactly those notes.
const now = () => new Date().toISOString();

export async function trashNote(id) {
  const { error } = await supabase.from('notes').update({ deleted_at: now() }).eq('id', id);
  if (error) throw error;
}

export async function restoreNote(id) {
  const { data, error } = await supabase.from('notes').update({ deleted_at: null }).eq('id', id).select('notebook_id').single();
  if (error) throw error;
  // its notebook may be in the trash too — bring that back (not its other notes) so the note is reachable
  await supabase.from('notebooks').update({ deleted_at: null }).eq('id', data.notebook_id).not('deleted_at', 'is', null);
}

// No error when the note is already gone (emptying the trash deletes a notebook
// before the notes trashed on their own, and the cascade may have taken them).
export async function deleteNoteForever(id) {
  const uid = await currentUserId();
  const paths = await imagePathsOf([id]);
  const { data, error } = await supabase.from('notes').delete().eq('id', id).eq('user_id', uid).select('id');
  if (error) throw error;
  if (data?.length) await removeImages(paths);
}

export async function trashNotebook(id) {
  const at = now();
  const { error } = await supabase.from('notebooks').update({ deleted_at: at }).eq('id', id);
  if (error) throw error;
  const res = await supabase.from('notes').update({ deleted_at: at }).eq('notebook_id', id).is('deleted_at', null);
  if (res.error) throw res.error;
}

export async function restoreNotebook(id, deletedAt) {
  const { error } = await supabase.from('notebooks').update({ deleted_at: null }).eq('id', id);
  if (error) throw error;
  const res = await supabase.from('notes').update({ deleted_at: null }).eq('notebook_id', id).eq('deleted_at', deletedAt);
  if (res.error) throw res.error;
}

// Owner-scoped: a notebook you can only see (a collaborator's) is refused, not silently skipped.
async function deleteOwnNotebook(id, uid) {
  const { data, error } = await supabase.from('notebooks').delete().eq('id', id).eq('user_id', uid).select('id');
  if (error) throw error;
  if (!data?.length) throw new Error('Notebook not found or not yours');
}

/** Deletes a notebook with all its notes (trashed ones too) and their images. */
export async function deleteNotebookForever(id) {
  const uid = await currentUserId();
  const paths = await imagePathsOf(await noteIdsIn([id]));
  await deleteOwnNotebook(id, uid); // the cascade removes its notes and blocks
  await removeImages(paths);
}

/** Moves every note (trashed ones stay trashed) into `targetId`, then deletes the empty notebook. */
export async function deleteNotebookKeepNotes(id, targetId) {
  if (!targetId) throw new Error('Choose a notebook to move the notes into');
  if (targetId === id) throw new Error("Notes can't be moved into the notebook being deleted");
  const uid = await currentUserId();
  const target = await live(supabase.from('notebooks').select('id').eq('id', targetId).eq('user_id', uid).limit(1));
  if (target.error) throw target.error;
  if (!target.data?.length) throw new Error('That notebook is gone or not yours');
  const moved = await supabase.from('notes').update({ notebook_id: targetId }).eq('notebook_id', id).eq('user_id', uid);
  if (moved.error) throw moved.error;
  // anything left behind would go with the cascade: stop rather than lose it
  const left = await supabase.from('notes').select('id').eq('notebook_id', id).limit(1);
  if (left.error) throw left.error;
  if (left.data?.length) throw new Error("Some notes couldn't be moved, so the notebook was kept");
  await deleteOwnNotebook(id, uid);
}

/** Everything in the trash: notebooks, and notes trashed on their own. */
export async function getTrash() {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user || !(await getFeatures()).study) return { notebooks: [], notes: [] };
  const [nbRes, noteRes] = await Promise.all([
    supabase.from('notebooks').select('id, title, deleted_at').eq('user_id', user.id).not('deleted_at', 'is', null).order('deleted_at', { ascending: false }),
    supabase.from('notes').select('id, title, notebook_id, deleted_at, notebooks(title, deleted_at)').eq('user_id', user.id).not('deleted_at', 'is', null).order('deleted_at', { ascending: false }),
  ]);
  if (nbRes.error) throw nbRes.error;
  if (noteRes.error) throw noteRes.error;
  const notebooks = (nbRes.data || []).map((nb) => ({
    ...nb,
    noteCount: (noteRes.data || []).filter((n) => n.notebook_id === nb.id && n.deleted_at === nb.deleted_at).length,
  }));
  // notes that went with their notebook are shown under it, not twice
  const notes = (noteRes.data || []).filter((n) => !(n.notebooks?.deleted_at && n.notebooks.deleted_at === n.deleted_at));
  return { notebooks, notes };
}

/** Deletes for good whatever has been in the trash longer than `days`. */
export async function purgeOldTrash(days = 30) {
  if (!(await getFeatures()).study) return;
  const cutoff = new Date(Date.now() - days * 86400000).toISOString();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return;
  const [nbs, notes] = await Promise.all([
    supabase.from('notebooks').select('id').eq('user_id', user.id).lt('deleted_at', cutoff),
    supabase.from('notes').select('id').eq('user_id', user.id).lt('deleted_at', cutoff),
  ]);
  for (const nb of nbs.data || []) await deleteNotebookForever(nb.id).catch(() => {});
  for (const n of notes.data || []) await deleteNoteForever(n.id).catch(() => {});
}

// Pins
export async function setNotePinned(id, pinned) {
  const { error } = await supabase.from('notes').update({ pinned }).eq('id', id);
  if (error) throw error;
}

// Review schedule
export const REVIEW_INTERVALS = [1, 3, 7, 14, 30, 60]; // days until the next review, by step
const daysFromNow = (d) => new Date(Date.now() + d * 86400000).toISOString();

export async function addToReview(id) {
  const { error } = await supabase.from('notes').update({ review_at: daysFromNow(REVIEW_INTERVALS[0]), review_step: 0 }).eq('id', id);
  if (error) throw error;
}

/** Reviewed today: push the next review further out (or back to the start if it was hard). */
export async function markReviewed(note, { hard = false } = {}) {
  const step = hard ? 0 : Math.min((note.review_step || 0) + 1, REVIEW_INTERVALS.length - 1);
  const review_at = daysFromNow(REVIEW_INTERVALS[step]);
  const { error } = await supabase.from('notes').update({ review_at, review_step: step }).eq('id', note.id);
  if (error) throw error;
  return { review_at, review_step: step };
}

export async function removeFromReview(id) {
  const { error } = await supabase.from('notes').update({ review_at: null, review_step: 0 }).eq('id', id);
  if (error) throw error;
}

// Study activity
const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
let lastBump = 0;
/** Counts an editing session — at most once a minute, so typing doesn't spam it. */
export async function bumpStudyActivity() {
  if (Date.now() - lastBump < 60000) return;
  lastBump = Date.now();
  if (!(await getFeatures()).activity) return;
  await supabase.rpc('bump_study_activity', { p_day: localDay() });
}

export async function getStudyActivity(days = 126) {
  if (!(await getFeatures()).activity) return null;
  const from = new Date();
  from.setDate(from.getDate() - days);
  const { data, error } = await supabase.from('study_activity').select('day, edits').gte('day', localDay(from));
  if (error) return null;
  return data || [];
}

// Daily challenges: stored in daily_challenges (supabase/schema_fixes.sql), else kept in this browser.
const CHALLENGE_KEY = (uid) => `devspaxe_challenges:${uid}`;
let challengeMode = null; // promise of 'db' | 'local'
const challengeStore = () => {
  if (!challengeMode) {
    challengeMode = supabase.from('daily_challenges').select('day').limit(1).then(
      ({ error }) => {
        if (error && !MISSING.has(error.code)) { challengeMode = null; return 'local'; }
        return error ? 'local' : 'db';
      },
      () => { challengeMode = null; return 'local'; },
    );
  }
  return challengeMode;
};
const challengeUid = async () => (await supabase.auth.getUser()).data?.user?.id || 'anon';
const readChallenges = (uid) => { try { const v = JSON.parse(localStorage.getItem(CHALLENGE_KEY(uid))); return Array.isArray(v) ? v : []; } catch { return []; } };
const writeChallenges = (uid, list) => { try { localStorage.setItem(CHALLENGE_KEY(uid), JSON.stringify(list)); } catch { /* storage full or blocked */ } };

/** Every challenge row for this user. */
export async function getChallengeLog() {
  const uid = await challengeUid();
  if ((await challengeStore()) === 'local') return readChallenges(uid);
  const { data, error } = await supabase.from('daily_challenges').select('*').eq('user_id', uid);
  if (error) throw error;
  return data || [];
}

/** Saves (inserts or updates) one row, keyed on day + kind. */
export async function saveChallenge(row) {
  const uid = await challengeUid();
  const full = { status: 'served', note_id: null, answer: null, correct: null, ...row, user_id: uid, updated_at: new Date().toISOString() };
  if ((await challengeStore()) === 'local') {
    const list = readChallenges(uid).filter((r) => !(r.day === full.day && r.kind === full.kind));
    list.push(full);
    writeChallenges(uid, list);
    return full;
  }
  const { data, error } = await supabase.from('daily_challenges').upsert(full, { onConflict: 'user_id,day,kind' }).select().single();
  if (error) throw error;
  return data;
}
export { localDay };

/** The most recently edited notes, with a short plain-text snippet of each. */
export async function getRecentNotes(limit = 7) {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return [];
  const { data, error } = await live(supabase.from('notes').select('id, title, notebook_id, updated_at, doc, notebooks(title)')
    .eq('user_id', user.id).order('updated_at', { ascending: false }).limit(limit));
  if (error) throw error;
  return (data || []).map(({ doc, ...n }) => {
    // a note that opens with its own title as a heading shouldn't repeat it
    const lines = docText(doc).split('\n').map((l) => l.trim()).filter(Boolean);
    if (lines[0] && lines[0].toLowerCase() === (n.title || '').trim().toLowerCase()) lines.shift();
    return { ...n, snippet: lines.join(' ').replace(/\s+/g, ' ').slice(0, 220) };
  });
}
