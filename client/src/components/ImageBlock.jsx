import { useState, useRef, useEffect } from 'react';
import { supabase } from '../lib/supabase';
import { Upload, Loader2, AlignLeft, AlignCenter, AlignRight } from 'lucide-react';

const SIGNED_URL_TTL_SECONDS = 60 * 60; // 1 hour; re-signed on every mount/path change

// The note-images bucket is private (see supabase/schema_fixes.sql) —
// access follows the note's own privacy/collaborator rules rather than
// every uploaded image being world-readable via a public CDN URL
// regardless of whether the note itself is private. A note uploaded
// before this fix stored a full public-bucket URL in content.url; this
// recovers the underlying path from that legacy URL so existing images
// don't just start 403ing once the bucket access model changes.
function extractLegacyPath(publicUrl) {
  if (!publicUrl) return null;
  const marker = '/object/public/note-images/';
  const idx = publicUrl.indexOf(marker);
  if (idx === -1) return null;
  return publicUrl.slice(idx + marker.length);
}

export default function ImageBlock({ block, onUpdate, readOnly = false }) {
  const content = block.content || {};
  const storedPath = content.path || extractLegacyPath(content.url);
  const align = content.align || 'center';
  const scale = content.scale || 100;
  const caption = content.caption || '';
  const blockTitle = content.title || '';

  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  // Keyed by path so a stale URL is never shown for a different image, and
  // so clearing it when the path goes away needs no setState in the effect.
  const [signed, setSigned] = useState({ path: null, url: '' });
  const displayUrl = storedPath && signed.path === storedPath ? signed.url : '';
  const [dragOver, setDragOver] = useState(false);
  // Bumped to force a fresh signed URL: on a timer before the current one
  // expires, and once on a load error (an image left open past the TTL
  // used to simply break).
  const [signNonce, setSignNonce] = useState(0);
  const loadRetriesRef = useRef(0);
  const fileInputRef = useRef(null);
  const replaceInputRef = useRef(null);

  // Resolve a short-lived signed URL for display. This also doubles as the
  // access check: createSignedUrl only succeeds if the caller passes the
  // bucket's RLS SELECT policy for this path (owner, collaborator, or a
  // public note), same as any other read of this object would.
  useEffect(() => {
    if (!storedPath) return;
    let cancelled = false;
    supabase.storage
      .from('note-images')
      .createSignedUrl(storedPath, SIGNED_URL_TTL_SECONDS)
      .then(({ data, error: signError }) => {
        if (cancelled) return;
        if (signError) {
          console.error('Failed to sign image URL:', signError);
          setSigned({ path: storedPath, url: '' });
          return;
        }
        setSigned({ path: storedPath, url: data.signedUrl });
      });
    const refresh = setTimeout(() => setSignNonce((n) => n + 1), (SIGNED_URL_TTL_SECONDS - 300) * 1000);
    return () => { cancelled = true; clearTimeout(refresh); };
  }, [storedPath, signNonce]);

  const handleImageError = () => {
    if (loadRetriesRef.current >= 2) return;
    loadRetriesRef.current += 1;
    setSignNonce((n) => n + 1);
  };

  const handleUpload = async (file) => {
    if (!file || readOnly) return;
    if (!file.type.startsWith('image/')) {
      setError('File must be an image');
      return;
    }
    if (!block.note_id) {
      setError('Cannot upload: this block is not attached to a note.');
      return;
    }

    setUploading(true);
    setError('');

    try {
      const fileExt = file.name.split('.').pop();
      const fileName = `${Math.random().toString(36).substring(2, 15)}_${Date.now()}.${fileExt}`;
      // Scoped under the note's id so storage RLS can tell which note an
      // object belongs to (see can_view_note_image/can_edit_note_image in
      // supabase/schema_fixes.sql) and so access tracks that note's own
      // privacy/collaborator settings instead of being bucket-wide.
      const filePath = `${block.note_id}/${fileName}`;

      const { error: uploadError } = await supabase.storage
        .from('note-images')
        .upload(filePath, file);

      if (uploadError) throw uploadError;

      const previousPath = storedPath;
      loadRetriesRef.current = 0;
      onUpdate({ content: { ...content, path: filePath, url: undefined } });
      // Replacing an image used to leave the old file in storage forever.
      if (previousPath && previousPath !== filePath && previousPath.startsWith(`${block.note_id}/`)) {
        supabase.storage.from('note-images').remove([previousPath]).catch(() => {});
      }
    } catch (err) {
      console.error('Error uploading image:', err);
      setError(err.message || 'Failed to upload image');
    } finally {
      setUploading(false);
    }
  };

  const onFileInputChange = (e) => {
    if (e.target.files && e.target.files[0]) {
      handleUpload(e.target.files[0]);
    }
    e.target.value = ''; // allow choosing the same file again
  };

  const handlePaste = (e) => {
    if (readOnly) return;
    const items = e.clipboardData?.items;
    if (!items) return;

    for (let i = 0; i < items.length; i++) {
      if (items[i].type.indexOf('image') !== -1) {
        const file = items[i].getAsFile();
        if (file) {
          e.preventDefault();
          handleUpload(file);
          break;
        }
      }
    }
  };

  const handleDragOver = (e) => {
    if (readOnly || !Array.from(e.dataTransfer?.types || []).includes('Files')) return;
    e.preventDefault();
    setDragOver(true);
  };

  const handleDrop = (e) => {
    setDragOver(false);
    if (readOnly) return;
    const file = Array.from(e.dataTransfer?.files || []).find((f) => f.type.startsWith('image/'));
    if (!file) return;
    e.preventDefault();
    handleUpload(file);
  };

  return (
    <div
      data-own-drop
      className={`rounded-xl border bg-surface overflow-hidden group transition-colors duration-200 ease-axis flex flex-col ${dragOver ? 'border-primary ring-2 ring-primary/30' : 'border-app-border hover:border-app-border-strong focus-within:border-accent/45'}`}
      onPaste={handlePaste}
      onDragOver={handleDragOver}
      onDragLeave={() => setDragOver(false)}
      onDrop={handleDrop}
      tabIndex={0} // To allow receiving paste events when focused
      aria-label={readOnly ? 'Image' : 'Image block — paste or drop an image to upload'}
    >
      {/* Header */}
      <div className="flex items-center justify-between px-3 py-2 bg-surface-bg border-b border-app-border shrink-0">
        <div className="flex items-center gap-2">
          <span className="text-[10px] font-bold text-ink-muted uppercase tracking-wider">Image</span>
          {readOnly ? (
            blockTitle ? <span className="text-xs text-ink-soft ml-2">{blockTitle}</span> : null
          ) : (
            <input
              type="text"
              placeholder="Name this block..."
              value={blockTitle}
              onChange={(e) => onUpdate({ content: { ...content, title: e.target.value } })}
              className="bg-transparent border-none outline-none text-xs text-ink-soft placeholder:text-ink-muted ml-2 w-32 focus:text-ink transition-colors"
            />
          )}
        </div>
      </div>

      <div className="p-4 flex flex-col items-center justify-center min-h-[150px] relative outline-none focus:outline-none">
        {error && (
          <div className="absolute top-4 left-4 right-4 bg-red-500/10 text-danger text-xs px-3 py-2 rounded-lg border border-red-500/20 text-center z-10">
            {error}
          </div>
        )}

        {uploading ? (
          <div className="flex flex-col items-center gap-2 text-ink-soft">
            <Loader2 className="animate-spin" size={24} />
            <span className="text-xs">Uploading image...</span>
          </div>
        ) : storedPath && !displayUrl ? (
          <div className="flex flex-col items-center gap-2 text-ink-soft">
            <Loader2 className="animate-spin" size={24} />
            <span className="text-xs">Loading image...</span>
          </div>
        ) : !storedPath ? (
          readOnly ? (
            <div className="text-ink-muted text-sm">No image provided</div>
          ) : (
            <div 
              className="w-full h-full min-h-[150px] border-2 border-dashed border-divider hover:border-primary/50 rounded-lg flex flex-col items-center justify-center gap-3 cursor-pointer bg-surface-sunk transition-colors group/upload"
              onClick={() => fileInputRef.current?.click()}
            >
            <div className="p-3 bg-surface-sunk rounded-full group-hover/upload:bg-primary/20 transition-colors group-hover/upload:text-primary text-ink-muted">
              <Upload size={24} />
            </div>
            <div className="text-center">
              <p className="text-sm text-ink-soft font-medium">Click to upload an image</p>
              <p className="text-xs text-ink-muted mt-1">Or drop one here, or paste from your clipboard</p>
            </div>
            <input 
              type="file" 
              ref={fileInputRef} 
              className="hidden" 
              accept="image/*" 
              onChange={onFileInputChange} 
            />
          </div>
          )
        ) : (
          <div className={`w-full flex flex-col group/image relative ${align === 'left' ? 'items-start' : align === 'right' ? 'items-end' : 'items-center'}`}>
            {/* Formatting Toolbar (visible on hover) */}
            {!readOnly && (
              <div className="absolute top-2 left-1/2 -translate-x-1/2 opacity-0 translate-y-1 group-hover/image:opacity-100 group-hover/image:translate-y-0 focus-within:opacity-100 focus-within:translate-y-0 transition-[opacity,transform] duration-200 ease-axis bg-surface-sunk border border-divider-strong rounded-lg p-1.5 flex items-center gap-2 z-10 backdrop-blur-md">
                <div className="flex items-center gap-0.5 bg-surface-sunk rounded px-1 py-0.5">
                  <button 
                    onClick={() => onUpdate({ content: { ...content, align: 'left' } })}
                    className={`p-1.5 rounded transition-colors ${align === 'left' ? 'bg-primary/20 text-primary' : 'text-ink-soft hover:text-ink hover:bg-surface-sunk'}`}
                    title="Align Left"
                  >
                    <AlignLeft size={14} />
                  </button>
                  <button 
                    onClick={() => onUpdate({ content: { ...content, align: 'center' } })}
                    className={`p-1.5 rounded transition-colors ${align === 'center' ? 'bg-primary/20 text-primary' : 'text-ink-soft hover:text-ink hover:bg-surface-sunk'}`}
                    title="Align Center"
                  >
                    <AlignCenter size={14} />
                  </button>
                  <button 
                    onClick={() => onUpdate({ content: { ...content, align: 'right' } })}
                    className={`p-1.5 rounded transition-colors ${align === 'right' ? 'bg-primary/20 text-primary' : 'text-ink-soft hover:text-ink hover:bg-surface-sunk'}`}
                    title="Align Right"
                  >
                    <AlignRight size={14} />
                  </button>
                </div>
                
                <div className="w-px h-4 bg-divider" />

                <button
                  type="button"
                  onClick={() => replaceInputRef.current?.click()}
                  className="px-2 py-1 rounded text-[10px] font-bold uppercase tracking-wider text-ink-soft hover:text-ink hover:bg-surface-sunk transition-colors"
                  title="Replace image"
                >
                  Replace
                </button>
                <input type="file" ref={replaceInputRef} className="hidden" accept="image/*" onChange={onFileInputChange} />

                <div className="w-px h-4 bg-divider" />

                <div className="flex items-center gap-2 px-2">
                  <span className="text-[10px] font-bold text-ink-muted uppercase">Scale</span>
                  <input 
                    type="range" 
                    min="10" 
                    max="100" 
                    value={scale} 
                    onChange={(e) => onUpdate({ content: { ...content, scale: parseInt(e.target.value) } })}
                    className="w-20 accent-primary"
                  />
                  <span className="text-[10px] text-ink-soft w-6 text-right">{scale}%</span>
                </div>
              </div>
            )}

            {/* Image */}
            <img 
              src={displayUrl}
              onError={handleImageError}
              alt={caption || blockTitle || 'Uploaded image'}
              className="rounded border border-divider shadow-lg object-contain transition-all"
              style={{ maxWidth: `${scale}%` }}
            />
            
            {/* Caption Input */}
            {(caption || !readOnly) && (
              <div className={`mt-3 w-full flex ${align === 'left' ? 'justify-start' : align === 'right' ? 'justify-end' : 'justify-center'}`}>
                {readOnly ? (
                  <span className="text-xs text-ink-soft text-center">{caption}</span>
                ) : (
                  <input
                    type="text"
                    placeholder="Add a caption..."
                    value={caption}
                    onChange={(e) => onUpdate({ content: { ...content, caption: e.target.value } })}
                    className="bg-transparent border-b border-transparent hover:border-divider-strong focus:border-primary outline-none text-xs text-ink-soft focus:text-ink placeholder:text-ink-muted text-center transition-colors min-w-[200px]"
                    style={{ width: `${scale}%` }}
                  />
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
