import { blockFiles, RUNNABLE_TYPES } from './blockFiles';
import { currentNote, sendToTerminal } from './bus';

/**
 * "Open in terminal": the block becomes files in ~/notes/<note>/, the
 * terminal cds there and runs it. Saving those files in the terminal's
 * editor writes back into the block.
 */
export function openBlockInTerminal(block, { run = true } = {}) {
  const note = currentNote();
  const runnable = note?.blocks().filter((b) => RUNNABLE_TYPES.has(b.type)) || [];
  const index = Math.max(1, runnable.findIndex((b) => b.id === block.id) + 1);
  const f = blockFiles(block, { noteTitle: note?.title() || 'scratch', index });
  if (!f) return false;
  const links = Object.fromEntries(Object.entries(f.links).map(([p, l]) => [p, { ...l, noteId: note?.noteId }]));
  sendToTerminal({ files: f.files, links, cwd: f.cwd, command: run ? f.command : '' });
  return true;
}
