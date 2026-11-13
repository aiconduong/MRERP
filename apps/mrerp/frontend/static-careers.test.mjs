import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname, basename } from 'node:path';
import { createHash } from 'node:crypto';
import { createStaticCareersMiddleware } from './static-careers.mjs';

const root = mkdtempSync(join(tmpdir(), 'mrerp-static-test-'));
const slug = 'qa-opening';
const source = 'https://qa.larksuite.com/docx/QA';
mkdirSync(join(root, slug));
const files = {};
for (const [name, body] of Object.entries({ 'index.html':'<!doctype html><h1>JD test</h1>', 'jd.css':'body{}', 'apply.js':'void 0;', 'cover.webp':'fake-cover', 'logo.webp':'fake-logo' })) {
  writeFileSync(join(root, slug, name), body);
  files[name] = createHash('sha256').update(body).digest('hex');
}
writeFileSync(join(root, 'registry.json'), JSON.stringify({ version:1, openings:[{ slug, source_url:source, files }] }));
let status = 200, payload = { slug, jd_url:source, private_note:'DO NOT RENDER' }, mode = 'json', calls = 0, forwarded;
const api = createServer((req, res) => {
  calls++; forwarded = req.headers;
  if (mode === 'disconnect') return res.destroy();
  res.writeHead(status, { 'Content-Type':'application/json' });
  res.end(mode === 'invalid' ? 'invalid json' : JSON.stringify(payload));
});
await new Promise(resolve => api.listen(0, '127.0.0.1', resolve));
const handler = createStaticCareersMiddleware({ root, apiTarget:`http://127.0.0.1:${api.address().port}`, required:true });
const app = createServer((req, res) => { void handler(req, res, () => { res.end('spa fallback'); }); });
await new Promise(resolve => app.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${app.address().port}/careers/${slug}`;
after(async () => {
  await Promise.all([app, api].map(server => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); })));
  const target = resolve(root);
  assert.equal(dirname(target), resolve(tmpdir()));
  assert.ok(basename(target).startsWith('mrerp-static-test-'));
  rmSync(target, {recursive:true});
});

test('serves approved public HTML/assets with CSP, redaction and HEAD', async () => {
  for (const suffix of ['', '/', '/assets/jd.css', '/assets/apply.js', '/assets/cover.webp', '/assets/logo.webp']) {
    const response = await fetch(base + suffix);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.ok(response.headers.get('content-security-policy').includes("connect-src 'self'"));
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    const body = await response.text();
    assert.ok(!body.includes('DO NOT RENDER') && !body.includes(root) && !body.includes('source_url'));
  }
  const response = await fetch(base, {method:'HEAD'});
  assert.equal(response.status, 200);
  assert.equal(await response.text(), '');
});

test('closed, forbidden, hidden/changed source or wrong opening fail closed for page and assets', async () => {
  for (const state of [{status:404}, {status:403}, {jd_url:''}, {jd_url:'https://qa.larksuite.com/docx/OTHER'}, {slug:'different-opening'}]) {
    status = state.status ?? 200;
    payload = {slug, jd_url:source, ...state};
    for (const suffix of ['', '/assets/cover.webp']) {
      const response = await fetch(base + suffix);
      assert.equal(response.status, 404);
      assert.ok(!(await response.text()).includes('JD test'));
    }
  }
  status = 200; payload = {slug, jd_url:source};
});

test('API failure, invalid JSON and disconnection do not serve a stale JD', async () => {
  for (const state of [{status:500,mode:'json'}, {status:200,mode:'invalid'}, {status:200,mode:'disconnect'}]) {
    status = state.status; mode = state.mode;
    const response = await fetch(base);
    assert.equal(response.status, 503);
    assert.ok(!(await response.text()).includes('JD test'));
  }
  status = 200; mode = 'json';
});

test('no privileged session is forwarded to public API', async () => {
  const response = await fetch(base, {headers:{Cookie:'sessionid=private',Authorization:'Bearer private'}});
  assert.equal(response.status, 200);
  assert.equal(forwarded.cookie, undefined);
  assert.equal(forwarded.authorization, undefined);
});

test('whitelist, traversal and methods cannot read registry or arbitrary source files', async () => {
  const before = calls;
  for (const suffix of ['/assets/index.html','/assets/registry.json','/assets/%2e%2e%2fregistry.json','/unknown']) {
    const response = await fetch(base + suffix);
    assert.equal(response.status, 404);
  }
  const response = await fetch(base, {method:'POST'});
  assert.equal(response.status, 405);
  assert.equal(calls, before);
  assert.equal(await (await fetch(base.replace(slug, 'other-opening'))).text(), 'spa fallback');
});

test('bad checksum or required missing registry prevents startup', () => {
  assert.throws(() => createStaticCareersMiddleware({root:join(root,'missing'),apiTarget:'http://127.0.0.1',required:true}), /missing/);
  writeFileSync(join(root, slug, 'apply.js'), 'tampered');
  assert.throws(() => createStaticCareersMiddleware({root,apiTarget:'http://127.0.0.1'}), /checksum/);
});
