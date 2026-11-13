import { test, expect } from '@playwright/test';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFile, mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join, dirname, basename } from 'node:path';
import { createHash } from 'node:crypto';
import { createStaticCareersMiddleware } from '../static-careers.mjs';

const slug = 'qa-opening';
const templateKey = '10000000-0000-0000-0000-000000000001';
const templateMarker = '__MRERP_OPENING_SLUG__';
const source = 'https://qa.larksuite.com/docx/QA';
let root:string, origin:string, status=200, jdURL=source, submits=0, submitted='';
const servers:ReturnType<typeof createServer>[]=[];

function api(request:IncomingMessage, response:ServerResponse) {
  response.setHeader('Content-Type','application/json');
  if (request.method === 'POST') {
    const chunks:Buffer[]=[];
    request.on('data', chunk => chunks.push(chunk));
    request.on('end', () => {
      submitted=Buffer.concat(chunks).toString(); submits++;
      response.statusCode=submits===1?400:201;
      response.end(JSON.stringify(submits===1?{errors:{cv:['CV chưa hợp lệ.']}}:{detail:'Đã nhận hồ sơ ứng tuyển.'}));
    });
  } else {
    response.statusCode=status;
    response.end(JSON.stringify({slug:request.url?.match(/\/openings\/([^/]+)/)?.[1] || slug,jd_url:jdURL}));
  }
}

test.beforeAll(async () => {
  // All content, upstream API and CV submissions in this suite are synthetic.
  root=await mkdtemp(join(tmpdir(),'mrerp-static-e2e-'));
  await mkdir(join(root,templateKey));
  const template=await readFile('jd-static/template.html','utf8');
  const page=template.replaceAll('{{TITLE}}','Vị trí QA').replaceAll('{{SLUG}}',templateMarker)
    .replaceAll('{{JD}}','<h6>Nội dung HR</h6><div class="callout-block" style="background-color:rgb(217,245,214);border-color:rgb(142,224,133)">JD thử nghiệm.</div>')
    .replace('href="http://127.0.0.1:4173/careers"','href="/careers"')
    .replaceAll('"./','`ASSET`').replaceAll('`ASSET`',`"/careers/${templateMarker}/assets/`);
  const pixel=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j99kAAAAASUVORK5CYII=','base64');
  const bodies:Record<string,Buffer|string>={'index.html':page,'jd.css':await readFile('jd-static/jd.css'),'apply.js':await readFile('jd-static/apply.js'),'cover.webp':pixel,'logo.webp':pixel};
  const hashes:Record<string,string>={};
  for(const [name,body] of Object.entries(bodies)){
    await writeFile(join(root,templateKey,name),body);
    hashes[name]=createHash('sha256').update(body).digest('hex');
  }
  await writeFile(join(root,'registry.json'),JSON.stringify({version:2,openings:[],templates:[{key:templateKey,title:'Vị trí QA',source_url:source,files:hashes}]}));
  const upstream=createServer(api);servers.push(upstream);
  await new Promise<void>(resolve=>upstream.listen(0,'127.0.0.1',resolve));
  const middleware=createStaticCareersMiddleware({root,apiTarget:`http://127.0.0.1:${(upstream.address() as AddressInfo).port}`,required:true});
  const app=createServer((request,response)=>{
    if(request.url?.startsWith('/api/'))return api(request,response);
    void middleware(request,response,()=>{
      response.setHeader('Content-Type','text/html; charset=utf-8');
      response.end('<a href="/careers/qa-opening">Vị trí QA</a>');
    });
  });servers.push(app);
  await new Promise<void>(resolve=>app.listen(0,'127.0.0.1',resolve));
  origin=`http://127.0.0.1:${(app.address() as AddressInfo).port}`;
});

test.afterAll(async()=>{
  await Promise.all(servers.map(server=>new Promise<void>(resolve=>{server.closeAllConnections();server.close(()=>resolve());})));
  expect(dirname(resolve(root))).toBe(resolve(tmpdir()));
  expect(basename(root).startsWith('mrerp-static-e2e-')).toBeTruthy();
  await rm(root,{recursive:true});
});

test('canonical link, reload, responsive JD and application use only this origin',async({page})=>{
  const requests:string[]=[];page.on('request',r=>requests.push(r.url()));
  await page.goto(`${origin}/careers`);
  await page.getByRole('link',{name:'Vị trí QA'}).click();
  await expect(page).toHaveURL(`${origin}/careers/${slug}`);
  await page.reload();
  await expect(page.getByRole('button',{name:'Gửi hồ sơ'})).toBeEnabled();
  await expect(page.locator('iframe')).toHaveCount(0);
  await expect(page.getByRole('heading',{name:'Nội dung HR'})).toBeVisible();
  for(const width of [1440,390]){
    await page.setViewportSize({width,height:900});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
  }
  await page.getByRole('link',{name:'Ứng tuyển',exact:true}).click();
  await page.getByLabel('Họ tên').fill('Ứng viên QA');
  await page.locator('[name=cv]').setInputFiles({name:'qa.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\nsynthetic')});
  await page.getByRole('checkbox').check();
  await page.getByRole('button',{name:'Gửi hồ sơ'}).click();
  await expect(page.getByRole('alert')).toContainText('CV chưa hợp lệ.');
  await expect(page.getByLabel('Họ tên')).toHaveValue('Ứng viên QA');
  await page.getByRole('button',{name:'Gửi hồ sơ'}).click();
  await expect(page.getByRole('heading',{name:'Đã nhận hồ sơ'})).toBeVisible();
  expect(submitted).toContain('name="full_name"');expect(submitted).toContain('name="cv"');expect(submitted).toContain('name="consent"');
  expect(submitted).not.toContain('name="email"');
  expect(requests.every(url=>new URL(url).origin===origin)).toBeTruthy();
});

test('closed, hidden JD or unavailable API blocks canonical page and its assets',async({page,request})=>{
  for(const state of [{status:404,jdURL:source,result:404},{status:200,jdURL:'',result:404},{status:500,jdURL:source,result:503}]){
    status=state.status;jdURL=state.jdURL;
    const response=await page.goto(`${origin}/careers/${slug}`);
    expect(response?.status()).toBe(state.result);
    await expect(page.locator('#apply')).toHaveCount(0);
    const asset=await request.get(`${origin}/careers/${slug}/assets/cover.webp`);
    expect(asset.status()).toBe(state.result);
  }
  status=200;jdURL=source;
});

test('a newly approved slug automatically gets the same JD and its application form',async({page})=>{
  const next='qa-new-opening';
  await page.goto(`${origin}/careers/${next}`);
  await expect(page.getByRole('button',{name:'Gửi hồ sơ'})).toBeEnabled();
  await expect(page.locator('form')).toHaveAttribute('data-opening',next);
  await expect(page.locator('script[src]')).toHaveAttribute('src',`/careers/${next}/assets/apply.js`);
  await expect(page.locator('iframe')).toHaveCount(0);
});
