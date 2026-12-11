import { WebContainer } from '@webcontainer/api';

// The page's one WebContainer (Node in the browser). WebContainer allows a
// single instance per tab, so Web App blocks and pipeline runs share it —
// each works in its own folder.

let instance = null;
let booting = null;

export async function getWebContainer() {
  if (instance) return instance;
  if (booting) return booting;
  // `coep` has to match the Cross-Origin-Embedder-Policy the page itself is
  // served with (vite.config.js, vercel.json, public/_headers all send
  // `credentialless`). Left out, it defaults to `require-corp`, and preview
  // iframes are blocked even though servers start fine.
  booting = WebContainer.boot({ coep: 'credentialless', workdirName: 'devspaxe' })
    .then((wc) => { instance = wc; return wc; })
    .finally(() => { booting = null; });
  return booting;
}

/** Why Node can't start on this page, or null if it can. */
export function webContainerUnavailableReason() {
  if (typeof window === 'undefined') return 'Not in a browser.';
  if (window.crossOriginIsolated) return null;
  const safari = /Safari/.test(navigator.userAgent) && !/Chrome|Chromium|Edg|Firefox/.test(navigator.userAgent);
  return safari
    ? "Safari can't run Node in the browser yet. Open DEVSPAXE in Chrome, Edge or Firefox."
    : "This page isn't cross-origin isolated. Reload once; if it persists, the site needs the COOP/COEP headers (see client/public/_headers).";
}

/** Write { "path/file": "text" } under `dir`, creating folders as needed. */
export async function writeFiles(wc, dir, files) {
  await wc.fs.mkdir(dir, { recursive: true });
  for (const [filePath, content] of Object.entries(files)) {
    const full = `${dir}/${filePath}`;
    const parent = full.split('/').slice(0, -1).join('/');
    if (parent) await wc.fs.mkdir(parent, { recursive: true });
    await wc.fs.writeFile(full, content ?? '');
  }
}
