import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
// Required for WebContainers: unlocks SharedArrayBuffer for multi-threaded WASM.
// This only covers `vite dev` and `vite preview` — it does nothing for the
// actual deployed build (e.g. on Vercel), which has no dev server to attach
// headers to. Without the equivalent headers set at the host/CDN level
// (see vercel.json), Web App blocks silently fail in production with
// "WebContainer.boot() is not supported" even though they work locally.
const coopCoepHeaders = {
  'Cross-Origin-Embedder-Policy': 'credentialless',
  'Cross-Origin-Opener-Policy': 'same-origin',
};

export default defineConfig({
  plugins: [react()],
  server: {
    headers: coopCoepHeaders,
  },
  preview: {
    headers: coopCoepHeaders,
  },
})
