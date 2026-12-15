// Local preview: the README's cards in light and dark, side by side, at GitHub's README width.
// Run `npm run render` first, then `npm run preview` and open the link it prints.
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PORT = Number(process.env.PORT) || 4173;

// One column per theme: drop the <source> tags and point every <img> at that theme's card.
const column = (readme, mode) =>
  readme.replace(/<!--[\s\S]*?-->/g, '').replace(/<source [^>]*>/g, '').replace(/-light\.svg"/g, `-${mode}.svg"`);

async function page() {
  const readme = await fs.readFile(path.join(REPO, 'README.md'), 'utf8');
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Profile preview</title>
<style>
  body{margin:0;font:14px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;display:flex;flex-wrap:wrap}
  section{flex:1 1 900px;padding:24px 0 48px}
  section.light{background:#ffffff;color:#1f2328} section.dark{background:#0d1117;color:#e6edf3}
  h2{max-width:830px;margin:0 auto 16px;font-size:13px;font-weight:600;opacity:.6;text-transform:uppercase;letter-spacing:.08em}
  .readme{max-width:830px;margin:0 auto} .readme p{margin:0 0 16px} .readme img{vertical-align:top}
</style></head><body>
<section class="light"><h2>GitHub light</h2><div class="readme">${column(readme, 'light')}</div></section>
<section class="dark"><h2>GitHub dark</h2><div class="readme">${column(readme, 'dark')}</div></section>
</body></html>`;
}

http.createServer(async (req, res) => {
  try {
    const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (url === '/') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end(await page()); }
    const file = path.join(REPO, path.normalize(url));
    if (!file.startsWith(path.join(REPO, 'profile', 'cards'))) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store' });
    res.end(await fs.readFile(file));
  } catch { res.writeHead(404); res.end(); }
}).listen(PORT, () => console.log(`Preview: http://localhost:${PORT}/`));
