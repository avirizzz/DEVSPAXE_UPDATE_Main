import { supabase } from './supabase';

// =============================================
// SUBJECTS
// =============================================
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

export async function deleteSubject(id) {
  const { error } = await supabase
    .from('subjects')
    .delete()
    .eq('id', id);
  if (error) throw error;
}

// =============================================
// NOTEBOOKS
// =============================================
export async function getNotebooks() {
  const { data, error } = await supabase
    .from('notebooks')
    .select('*')
    .order('created_at', { ascending: true });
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

export async function deleteNotebook(id) {
  const { error } = await supabase
    .from('notebooks')
    .delete()
    .eq('id', id);
  if (error) throw error;
}

// =============================================
// NOTES
// =============================================
export async function getNotes(notebookId) {
  const { data, error } = await supabase
    .from('notes')
    .select('*')
    .eq('notebook_id', notebookId)
    .order('created_at', { ascending: true });
  if (error) throw error;
  return data;
}

// Fetch a single note's metadata by id alone, independent of whichever
// notebook list happens to be loaded client-side. This is the authoritative
// source NoteEditor uses for title/owner/privacy — it works correctly even
// for a note opened via "Shared With Me", whose parent notebook may belong
// to a different user and never appear in this user's own notebooks list.
export async function getNoteMeta(noteId) {
  const { data, error } = await supabase
    .from('notes')
    .select('*, notebooks(title)')
    .eq('id', noteId)
    .single();
  if (error) throw error;
  return data;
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

export const searchNotes = async (query) => {
  if (!query || !query.trim()) return [];

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return [];

  const pattern = `%${query}%`;

  const { data: notes, error: notesError } = await supabase
    .from('notes')
    .select('*')
    .eq('user_id', user.id)
    .ilike('title', pattern);

  if (notesError) throw notesError;

  // Text blocks store their body in content.html (rich text); older/plain
  // blocks may use content.text. Search both so results aren't silently missed.
  const [textResult, htmlResult] = await Promise.all([
    supabase.from('blocks').select('note_id, content').eq('user_id', user.id).ilike('content->>text', pattern),
    supabase.from('blocks').select('note_id, content').eq('user_id', user.id).ilike('content->>html', pattern),
  ]);

  if (textResult.error) throw textResult.error;
  if (htmlResult.error) throw htmlResult.error;

  const blockNoteIds = [...(textResult.data || []), ...(htmlResult.data || [])].map(b => b.note_id);
  const titleNoteIds = notes.map(n => n.id);
  const combinedIds = [...new Set([...titleNoteIds, ...blockNoteIds])];

  if (combinedIds.length === 0) return [];

  const { data: results, error } = await supabase
    .from('notes')
    .select('*, notebooks(title)')
    .in('id', combinedIds)
    .order('updated_at', { ascending: false });

  if (error) throw error;
  return results;
}

// =============================================
// BLOCKS
// =============================================
export async function getBlocks(noteId) {
  const { data, error } = await supabase
    .from('blocks')
    .select('*')
    .eq('note_id', noteId)
    .order('order_index', { ascending: true });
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

// Reorders every block in one atomic server-side transaction (see
// supabase/schema_fixes.sql for the `reorder_blocks` function). A move that
// fails partway no longer leaves order_index corrupted or costs one
// round-trip per block.
export async function reorderBlocks(noteId, blockIds) {
  const { error } = await supabase.rpc('reorder_blocks', {
    p_note_id: noteId,
    p_block_ids: blockIds,
  });
  if (error) throw error;
}

// ==========================================
// PUBLIC APIs (No Authentication Required)
// ==========================================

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

// =============================================
// ROADMAPS
// =============================================
export async function getRoadmaps() {
  const { data, error } = await supabase
    .from('roadmaps')
    .select('*')
    .order('created_at', { ascending: true });
  if (error) {
    if (error.code === '42P01') return [];
    console.error('Error fetching roadmaps:', error);
    return [];
  }
  return data;
}

export async function createRoadmap(title, subjectId, notebookId, nodes = [], edges = []) {
  const { data: { user } } = await supabase.auth.getUser();
  const insertData = { title, nodes, edges, user_id: user.id };
  if (subjectId) insertData.subject_id = subjectId;
  if (notebookId) insertData.notebook_id = notebookId;
  const { data, error } = await supabase
    .from('roadmaps')
    .insert(insertData)
    .select()
    .single();
  if (error) {
    if (error.code === 'PGRST204' || error.message?.includes('subject_id')) {
      delete insertData.subject_id;
      const fallback = await supabase.from('roadmaps').insert(insertData).select().single();
      if (fallback.error) throw fallback.error;
      return fallback.data;
    }
    throw error;
  }
  return data;
}

export async function updateRoadmap(id, nodes, edges) {
  const { data, error } = await supabase
    .from('roadmaps')
    .update({ nodes, edges })
    .eq('id', id)
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function renameRoadmap(id, title) {
  const { data, error } = await supabase
    .from('roadmaps')
    .update({ title })
    .eq('id', id)
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function deleteRoadmap(id) {
  const { error } = await supabase
    .from('roadmaps')
    .delete()
    .eq('id', id);
  if (error) throw error;
}

// =============================================
// COLLABORATORS
// =============================================
// Uses a security-definer RPC rather than selecting `note_collaborators`
// joined with `profiles` directly: the `profiles` RLS policy only allows a
// user to read their own row, so a direct join would silently return
// `profiles: null` for every collaborator except the caller. The RPC checks
// the caller is actually the owner or a collaborator on this note, then
// returns the collaborator list with emails already attached.
export async function getCollaborators(noteId) {
  const { data, error } = await supabase.rpc('get_note_collaborators', { p_note_id: noteId });
  if (error) {
    if (error.code === '42P01' || error.code === '42883') return []; // table/function not migrated yet
    throw error;
  }
  return (data || []).map(c => ({ ...c, profiles: { email: c.email } }));
}

export async function addCollaborator(noteId, email, role = 'viewer') {
  // 1. Find user by exact email via a security-definer RPC. Previously this
  // queried `profiles` directly with a RLS policy that let any signed-in
  // user SELECT every row — i.e. dump every registered email address. The
  // RPC only ever returns a single id for an exact match (same trade-off as
  // "invite by email" on most SaaS products), never the table.
  const { data: userId, error: lookupError } = await supabase.rpc('find_user_id_by_email', { p_email: email });
  if (lookupError) throw lookupError;
  if (!userId) throw new Error('User not found');

  // 2. Insert into note_collaborators
  const { error } = await supabase
    .from('note_collaborators')
    .insert({ note_id: noteId, user_id: userId, role });

  if (error) {
    if (error.code === '23505') throw new Error('User is already a collaborator');
    throw error;
  }

  // 3. Re-fetch via the RPC so we get the email back without needing a
  // direct `profiles` read.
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
  
  // Flatten data
  return data.map(item => ({
    ...item.notes,
    collaborator_role: item.role
  }));
}
