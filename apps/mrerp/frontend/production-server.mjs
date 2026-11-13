import { createServer } from 'node:http';
import { readFile, realpath, stat } from 'node:fs/promises';
import { resolve, sep, extname } from 'node:path';
import { createStaticCareersMiddleware } from './static-careers.mjs';

const root = await realpath(resolve(process.env.FRONTEND_DIST || './dist'));
const careers = createStaticCareersMiddleware({ root: process.env.STATIC_JD_ROOT || '/run/recruitment-static',
  apiTarget: process.env.ERP_INTERNAL_ORIGIN || 'http://backend:8000', required: process.env.STATIC_JD_REQUIRED !== 'false' });
const types = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8',
  '.png':'image/png', '.webp':'image/webp', '.svg':'image/svg+xml', '.ico':'image/x-icon', '.woff2':'font/woff2', '.json':'application/json' };
const server = createServer(async (req, res) => {
  try {
    if (req.url === '/healthz') { res.writeHead(200); res.end('ok'); return; }
    await careers(req, res, async () => {
      try {
        if (!['GET','HEAD'].includes(req.method)) { res.writeHead(405); res.end(); return; }
        const path = decodeURIComponent(new URL(req.url, 'http://frontend').pathname);
        if (path.includes('\\') || path.includes('\0') || path.startsWith('/api/') || path.split('/').some(p => p.startsWith('.'))) { res.writeHead(404); res.end(); return; }
        let target = resolve(root, '.'+path);
        if (target !== root && !target.startsWith(root+sep)) { res.writeHead(404); res.end(); return; }
        try { if (!(await stat(target)).isFile()) target = resolve(root, 'index.html'); }
        catch { if (extname(path)) { res.writeHead(404); res.end(); return; } target = resolve(root, 'index.html'); }
        target = await realpath(target);
        if (!target.startsWith(root+sep)) { res.writeHead(404); res.end(); return; }
        const data = await readFile(target);
        res.writeHead(200, { 'Content-Type': types[extname(target)] || 'application/octet-stream',
          'X-Content-Type-Options':'nosniff', 'Cache-Control': extname(target)==='.html' ? 'no-store' : 'public, max-age=3600' });
        res.end(req.method==='HEAD' ? undefined : data);
      } catch { if (!res.headersSent) res.writeHead(503); res.end(); }
    });
  } catch { if (!res.headersSent) res.writeHead(503); res.end(); }
});
server.listen(Number(process.env.PORT || 4173), '0.0.0.0');
for (const signal of ['SIGTERM','SIGINT']) process.on(signal, () => server.close(() => process.exit(0)));
