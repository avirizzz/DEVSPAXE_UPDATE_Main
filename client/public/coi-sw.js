// Cross-origin isolation (COOP/COEP) for hosts that can't send the headers; WebContainers need it for SharedArrayBuffer.
// index.html registers this only when the page isn't already isolated.

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

// Only documents and same-origin worker scripts carry these headers.
const needsHeaders = (request) => request.mode === 'navigate' || request.destination === 'worker' || request.destination === 'sharedworker';

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (!needsHeaders(request) || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(
    fetch(request).then((response) => {
      // opaque redirects and errors pass through untouched
      if (response.type === 'opaqueredirect' || response.status === 0) return response;
      const headers = new Headers(response.headers);
      headers.set('Cross-Origin-Embedder-Policy', 'credentialless');
      headers.set('Cross-Origin-Opener-Policy', 'same-origin');
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
    })
  );
});
