import React, { useEffect, useState } from 'react';

// Hosts the "Pop Out" preview for an HTML/CSS code block in its own tab.
// This page's own top-level document never runs user code — it only ever
// renders a sandboxed (`allow-scripts`, no `allow-same-origin`) iframe, the
// same boundary the inline preview already uses. The HTML comes in via the
// URL hash fragment, which browsers never send to any server (ours or
// anyone else's), so no code is transmitted or logged anywhere to get here.
export default function SandboxPreview() {
  const [html, setHtml] = useState(null);

  useEffect(() => {
    try {
      const raw = window.location.hash.slice(1);
      setHtml(raw ? decodeURIComponent(raw) : '');
    } catch (err) {
      console.error('Failed to decode preview content:', err);
      setHtml('');
    }
  }, []);

  if (html === null) return null;

  if (!html) {
    return (
      <div style={{ position: 'fixed', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'sans-serif', color: '#666' }}>
        Nothing to preview.
      </div>
    );
  }

  return (
    <iframe
      title="Sandboxed code preview"
      srcDoc={html}
      sandbox="allow-scripts"
      style={{ position: 'fixed', inset: 0, width: '100%', height: '100%', border: 'none', background: '#fff' }}
    />
  );
}
