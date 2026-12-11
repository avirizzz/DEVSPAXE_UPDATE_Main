import { useState } from 'react';

// Hosts the "Pop Out" preview of an HTML/CSS block. This document never runs user code: it only renders a sandboxed
// (allow-scripts, no allow-same-origin) iframe. The HTML arrives in the URL hash, which browsers never send to a server.
function readHtmlFromHash() {
  try {
    const raw = window.location.hash.slice(1);
    return raw ? decodeURIComponent(raw) : '';
  } catch (err) {
    console.error('Failed to decode preview content:', err);
    return '';
  }
}

export default function SandboxPreview() {
  const [html] = useState(readHtmlFromHash);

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
