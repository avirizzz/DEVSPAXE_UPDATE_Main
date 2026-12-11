#!/usr/bin/env node
// One-time migration: converts each note's flat `blocks` array into `notes.doc` (Tiptap/ProseMirror JSON).
// Safe to re-run: only notes whose `doc` is still the empty `{}` are touched, and `blocks` rows are never modified.
// Needs the Supabase service_role key (bypasses RLS). Pass it inline, never commit it.
// Usage (from client/): SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/migrate-notes-to-doc.mjs [--dry-run]

import { JSDOM } from 'jsdom';
import { createClient } from '@supabase/supabase-js';
import { buildDocFromBlocks, isRealDoc } from '../src/components/editor/legacyDoc.js';

// generateJSON needs DOMParser, which only exists in browsers; this is a plain-Node polyfill.
const dom = new JSDOM('');
global.window = dom.window;
global.document = dom.window.document;
global.DOMParser = dom.window.DOMParser;
global.Node = dom.window.Node;

const buildDoc = buildDocFromBlocks;

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    console.error(
      'Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (the service_role key from\n' +
      'Supabase -> Settings -> API -- NOT the anon key) as env vars before running this.'
    );
    process.exit(1);
  }

  const supabase = createClient(url, key);

  const { data: notes, error: notesErr } = await supabase.from('notes').select('id, title, doc');
  if (notesErr) throw notesErr;

  const pending = notes.filter((n) => !isRealDoc(n.doc));
  console.log(`${notes.length} notes total, ${pending.length} not yet migrated.${dryRun ? ' (dry run — nothing will be written)' : ''}\n`);

  let migrated = 0;
  let failed = 0;

  for (const note of pending) {
    try {
      const { data: blocks, error: blocksErr } = await supabase
        .from('blocks')
        .select('*')
        .eq('note_id', note.id)
        .order('order_index', { ascending: true });
      if (blocksErr) throw blocksErr;

      const doc = buildDoc(blocks || []);

      if (dryRun) {
        console.log(`[dry-run] "${note.title}" (${note.id}) — ${blocks?.length || 0} blocks -> ${doc.content.length} doc nodes`);
      } else {
        const { error: updateErr } = await supabase.from('notes').update({ doc }).eq('id', note.id);
        if (updateErr) throw updateErr;
        console.log(`[ok] "${note.title}" (${note.id})`);
      }
      migrated++;
    } catch (err) {
      failed++;
      console.error(`[FAILED] "${note.title}" (${note.id}):`, err.message);
    }
  }

  console.log(`\nDone. ${migrated} ${dryRun ? 'would be migrated' : 'migrated'}, ${failed} failed.`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error('Migration script crashed:', err);
  process.exit(1);
});
