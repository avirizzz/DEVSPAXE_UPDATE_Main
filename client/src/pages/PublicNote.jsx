import { useState, useEffect } from 'react';
import { useParams, Link } from 'react-router-dom';
import { Loader2, AlertCircle } from 'lucide-react';
import * as api from '../lib/api';
import TiptapNoteBody from '../components/editor/TiptapNoteBody';

/**
 * Public, read-only view of a shared note. Renders the same continuous
 * document as the editor (prose + embeds) in read-only mode — the old
 * flat block list this page used to render from `blocks` no longer
 * reflects the note's content now that prose lives in `notes.doc`.
 * Viewers can still run code and step through diagrams; nothing they do
 * is saved.
 */
export default function PublicNote() {
  const { noteId } = useParams();
  const [note, setNote] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    let cancelled = false;
    api.getPublicNote(noteId)
      .then((data) => { if (!cancelled) setNote(data); })
      .catch((err) => {
        console.error(err);
        if (!cancelled) setError('Note not found, or it is not public.');
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [noteId]);

  if (loading) {
    return (
      <div className="flex h-screen items-center justify-center bg-paper text-ink">
        <Loader2 size={28} className="animate-spin text-primary" aria-label="Loading" />
      </div>
    );
  }

  if (error || !note) {
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-4 bg-paper text-ink">
        <AlertCircle size={44} className="text-danger" aria-hidden="true" />
        <h1 className="text-xl font-bold">Access denied</h1>
        <p className="text-ink-muted">{error}</p>
        <Link to="/" className="mt-4 rounded-lg bg-surface px-4 py-2 text-sm transition-colors hover:bg-surface-sunk">
          Return home
        </Link>
      </div>
    );
  }

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-paper text-ink">
      <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b border-divider bg-paper/90 px-6 backdrop-blur-md">
        <div className="flex min-w-0 items-center gap-3">
          <Link to="/" className="text-sm font-bold tracking-tight text-ink">DEVSPAXE</Link>
          <span className="h-4 w-px bg-divider" aria-hidden="true" />
          <h1 className="truncate text-sm font-medium">{note.title}</h1>
        </div>
        <div className="shrink-0 text-xs text-ink-muted">
          Shared by {note.profiles?.email || 'Anonymous'} · read-only
        </div>
      </header>
      <TiptapNoteBody noteId={noteId} readOnly publicMode />
    </div>
  );
}
