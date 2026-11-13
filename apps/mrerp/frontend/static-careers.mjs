import { readFileSync, realpathSync, existsSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { createHash } from 'node:crypto';

const types = {
  'index.html': 'text/html; charset=utf-8',
  'jd.css': 'text/css; charset=utf-8',
  'apply.js': 'text/javascript; charset=utf-8',
  'cover.webp': 'image/webp',
  'logo.webp': 'image/webp',
};
const csp = "default-src 'none'; img-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";
const marker = '__MRERP_OPENING_SLUG__';

function loadSnapshots(root, required) {
  const snapshots = { openings: new Map(), templates: new Map(), catalogMode: false };
  if (!existsSync(resolve(root, 'registry.json'))) {
    if (required) throw new Error('Configured static JD registry is missing');
    return snapshots;
  }
  const realRoot = realpathSync(root);
  const registry = JSON.parse(readFileSync(resolve(root, 'registry.json'), 'utf8'));
  if (![1, 2].includes(registry.version) || !Array.isArray(registry.openings)) throw new Error('Invalid static JD registry');
  snapshots.catalogMode = registry.version === 2;
  if (snapshots.catalogMode && !Array.isArray(registry.templates)) throw new Error('Invalid static JD catalog');
  for (const item of [...registry.openings, ...(registry.templates || [])]) {
    const key = item.key || item.slug;
    if (typeof key !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(key)) throw new Error('Invalid static JD key');
    const source = new URL(item.source_url);
    if (source.protocol !== 'https:' || source.username || source.password || !source.hostname.endsWith('.larksuite.com')) throw new Error('Invalid static JD source');
    const directory = realpathSync(resolve(realRoot, key));
    if (!directory.startsWith(`${realRoot}${sep}`)) throw new Error('Static JD outside its root');
    const files = new Map();
    for (const filename of Object.keys(types)) {
      const path = realpathSync(resolve(directory, filename));
      if (!path.startsWith(`${directory}${sep}`)) throw new Error('Static JD asset outside its directory');
      const body = readFileSync(path);
      if (createHash('sha256').update(body).digest('hex') !== item.files?.[filename]) throw new Error('Static JD checksum mismatch');
      files.set(filename, body);
    }
    const collection = item.key ? snapshots.templates : snapshots.openings;
    const identity = item.key ? item.source_url : item.slug;
    if (collection.has(identity)) throw new Error('Duplicate static JD identity');
    collection.set(identity, { source: item.source_url, files });
  }
  return snapshots;
}

function send(response, request, status, type, body, preview = false) {
  response.writeHead(status, {
    'Content-Type': type,
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'Content-Security-Policy': preview ? csp.replace("frame-ancestors 'none'", "frame-ancestors 'self'") : csp,
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': preview ? 'SAMEORIGIN' : 'DENY',
    ...(status === 405 ? { Allow: 'GET, HEAD' } : {}),
  });
  response.end(request.method === 'HEAD' ? undefined : body);
}

function errorPage(response, request, status, preview = false) {
  const text = status === 404 ? 'Tin không còn khả dụng.' : status === 403 ? 'Bạn chưa có quyền xem JD này.' : status === 405 ? 'Phương thức không hợp lệ.' : 'Chưa tải được JD tĩnh. Vui lòng thử lại.';
  send(response, request, status, types['index.html'], `<!doctype html><html lang="vi"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Tuyển dụng · MR ECOM</title><main><h1>${text}</h1><a href="${preview ? '/' : '/careers'}">${preview ? 'Về ERP' : 'Tất cả vị trí'}</a></main></html>`, preview);
}

function renderPage(snapshot, identity, preview) {
  let html = snapshot.files.get('index.html').toString('utf8');
  if (preview) {
    html = html.replace(/<!--MRERP_TOOLBAR_START-->[\s\S]*?<!--MRERP_TOOLBAR_END-->/g, '')
      .replace(/<!--MRERP_APPLICATION_START-->[\s\S]*?<!--MRERP_APPLICATION_END-->/g, '')
      .replace(/<script\b[^>]*src="[^"]*\/apply\.js"[^>]*><\/script>/g, '')
      .replaceAll(`/careers/${marker}/assets/`, `/recruitment/jd-preview/${identity}/assets/`);
  } else html = html.replaceAll(marker, identity);
  if (html.includes(marker)) throw new Error('Unresolved JD template marker');
  return Buffer.from(html);
}

export function createStaticCareersMiddleware({ root, apiTarget, required = false }) {
  const snapshots = loadSnapshots(root, required);
  return async (request, response, next) => {
    const path = new URL(request.url || '/', 'http://mrerp.local').pathname;
    const preview = path.startsWith('/recruitment/jd-preview/');
    const prefix = /^\/careers\/([^/]+)(?:\/|$)/.exec(path);
    if (!preview && (!prefix || (!snapshots.catalogMode && !snapshots.openings.has(prefix[1])))) return next();
    const match = (preview ? /^\/recruitment\/jd-preview\/([0-9a-f-]{36})(?:\/assets\/([^/]+))?\/?$/ : /^\/careers\/([a-z0-9-]+)(?:\/assets\/([^/]+))?\/?$/).exec(path);
    if (!match || (match[2] && match[2] === 'index.html')) return errorPage(response, request, 404, preview);
    const filename = match[2] || 'index.html';
    if (!types[filename]) return errorPage(response, request, 404, preview);
    if (!['GET', 'HEAD'].includes(request.method || '')) return errorPage(response, request, 405, preview);
    try {
      // The ERP API decides publication, deadline, active Team and JD visibility.
      // No browser session, privileged credential or Lark request is forwarded.
      const endpoint = preview ? `/api/v1/recruitment/jd-preview/${match[1]}/` : `/api/v1/public/recruitment/openings/${encodeURIComponent(match[1])}/`;
      const headers = { Accept: 'application/json' };
      if (preview && request.headers.cookie) headers.Cookie = request.headers.cookie;
      const upstream = await fetch(new URL(endpoint, apiTarget), { headers, redirect: 'error', signal: AbortSignal.timeout(5000) });
      if ([401, 403, 404].includes(upstream.status)) return errorPage(response, request, preview && upstream.status !== 404 ? 403 : 404, preview);
      if (!upstream.ok) throw new Error('Public opening unavailable');
      const opening = await upstream.json();
      if ((preview ? opening.uuid : opening.slug) !== match[1]) return errorPage(response, request, 404, preview);
      const source = preview ? opening.url : opening.jd_url;
      if (!source && !preview) {
        if (snapshots.catalogMode && opening.jd_content === '') return next();
        return errorPage(response, request, 404);
      }
      const pinned = snapshots.openings.get(match[1]);
      const snapshot = snapshots.templates.get(source) || ((!preview && pinned?.source === source) ? pinned : undefined);
      if (!snapshot || (preview && !opening.static_ready)) return errorPage(response, request, snapshots.catalogMode ? 503 : 404, preview);
      const body = filename === 'index.html' ? renderPage(snapshot, match[1], preview) : snapshot.files.get(filename);
      send(response, request, 200, types[filename], body, preview);
    } catch {
      // Never fall back to a cached JD or the Lark application on API failure.
      errorPage(response, request, 503, preview);
    }
  };
}

export function staticCareers(options) {
  return {
    name: 'mrerp-static-careers',
    configureServer(server) { server.middlewares.use(createStaticCareersMiddleware(options)); },
    configurePreviewServer(server) { server.middlewares.use(createStaticCareersMiddleware(options)); },
  };
}
