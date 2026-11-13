import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname, basename } from 'node:path';
import { createHash } from 'node:crypto';
import { createStaticCareersMiddleware } from './static-careers.mjs';

const root = mkdtempSync(join(tmpdir(), 'mrerp-catalog-test-'));
const key = '10000000-0000-0000-0000-000000000001';
const source = 'https://qa.larksuite.com/docx/QA';
mkdirSync(join(root, key));
const html = '<!doctype html><!--MRERP_TOOLBAR_START--><nav>Apply</nav><!--MRERP_TOOLBAR_END--><link rel="stylesheet" href="/careers/__MRERP_OPENING_SLUG__/assets/jd.css"><script src="/careers/__MRERP_OPENING_SLUG__/assets/apply.js" defer></script><h1>HR JD</h1><!--MRERP_APPLICATION_START--><form data-opening="__MRERP_OPENING_SLUG__">Name/CV</form><!--MRERP_APPLICATION_END-->';
const hashes = {};
for (const [name, body] of Object.entries({'index.html':html,'jd.css':'body{}','apply.js':'void 0','cover.webp':'fake','logo.webp':'fake'})) {
  writeFileSync(join(root, key, name), body);
  hashes[name] = createHash('sha256').update(body).digest('hex');
}
writeFileSync(join(root, 'registry.json'), JSON.stringify({version:2,openings:[],templates:[{key,title:'HR JD',source_url:source,files:hashes}]}));
let lastCookie, mode='open';
const api=createServer((req,res)=>{
  lastCookie=req.headers.cookie;
  const preview=req.url.includes('/jd-preview/');
  const allowed=!preview||lastCookie==='sessionid=allowed';
  res.writeHead(!allowed?403:mode==='closed'?404:200,{'Content-Type':'application/json'});
  const slug=req.url.match(/\/openings\/([^/]+)/)?.[1];
  res.end(JSON.stringify(preview?{uuid:key,url:source,static_ready:true}:{slug,jd_url:mode==='missing'?'https://qa.larksuite.com/docx/MISSING':mode==='legacy'?'':source,jd_content:''}));
});
await new Promise(resolve=>api.listen(0,'127.0.0.1',resolve));
const handler=createStaticCareersMiddleware({root,apiTarget:`http://127.0.0.1:${api.address().port}`,required:true});
const app=createServer((req,res)=>{void handler(req,res,()=>res.end('legacy SPA'));});
await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
const base=`http://127.0.0.1:${app.address().port}`;
after(async()=>{
  await Promise.all([app,api].map(server=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve);})));
  assert.equal(dirname(resolve(root)),resolve(tmpdir()));assert.ok(basename(root).startsWith('mrerp-catalog-test-'));
  rmSync(root,{recursive:true});
});

test('new approved slugs resolve the same source template without per-opening installation',async()=>{
  for(const slug of ['new-approved-one','new-approved-two']){
    const response=await fetch(`${base}/careers/${slug}`,{headers:{Cookie:'sessionid=private'}});
    assert.equal(response.status,200);
    const html=await response.text();assert.ok(html.includes(`data-opening="${slug}"`));
    assert.ok(html.includes(`/careers/${slug}/assets/jd.css`));
    assert.ok(!html.includes('__MRERP_OPENING_SLUG__')&&!html.includes(key)&&!html.includes('iframe'));
    assert.equal(lastCookie,undefined);
  }
});

test('protected preview and every asset require the viewers ERP session',async()=>{
  const path=`${base}/recruitment/jd-preview/${key}`;
  assert.equal((await fetch(path)).status,403);
  assert.equal((await fetch(`${path}/assets/cover.webp`)).status,403);
  const response=await fetch(path,{headers:{Cookie:'sessionid=allowed',Authorization:'Bearer ignored'}});
  assert.equal(response.status,200);assert.equal(response.headers.get('x-frame-options'),'SAMEORIGIN');
  const html=await response.text();assert.ok(html.includes(`/recruitment/jd-preview/${key}/assets/jd.css`));
  assert.ok(!html.includes('<form')&&!html.includes('<script')&&!html.includes('__MRERP_OPENING_SLUG__'));
});

test('closed or missing static source never falls back to Lark; unlinked legacy stays compatible',async()=>{
  mode='closed';assert.equal((await fetch(`${base}/careers/new-job`)).status,404);
  mode='missing';const missing=await fetch(`${base}/careers/new-job`);assert.equal(missing.status,503);assert.ok(!(await missing.text()).includes('larksuite'));
  mode='legacy';assert.equal(await(await fetch(`${base}/careers/legacy-job`)).text(),'legacy SPA');mode='open';
});
