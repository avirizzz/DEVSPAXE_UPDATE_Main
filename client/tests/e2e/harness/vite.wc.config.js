import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
const headers = { 'Cross-Origin-Embedder-Policy': 'credentialless', 'Cross-Origin-Opener-Policy': 'same-origin' };
export default defineConfig({
  root: path.resolve(__dirname, '../../..'),
  plugins: [react()],
  // tests talk to a local copy of the server with sign-in stubbed (testserver.cjs, port 5099)
  define: { 'import.meta.env.VITE_API_URL': JSON.stringify(process.env.E2E_API || 'http://localhost:5099/api') },
  server: { headers, allowedHosts: true },
  resolve: { alias: [{ find: /^(\.\.?\/)+(lib\/)?supabase$/, replacement: path.resolve(__dirname, 'mockSupabase.js') }] },
});
