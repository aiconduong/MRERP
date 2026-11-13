import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const assets = path.resolve('jd-static');
const trial = '/jd-static-trial/qa/index.html';
const opening = '/api/v1/public/recruitment/openings/qa-opening/';
const sample = '<table><tbody><tr><td>Logo</td><td><strong>Vị trí thử nghiệm</strong></td></tr></tbody></table><h6>Nội dung HR</h6><div class="callout-block" style="background-color:rgb(217,245,214);border-color:rgb(142,224,133)">Nội dung giữ nguyên.</div>';

test.beforeEach(async ({ page }) => {
  // Every API request is intercepted: never submit a synthetic CV to the live app.
  await page.route('**/api/**', route => route.fulfill({ status:404, json:{detail:'Không tìm thấy.'} }));
  await page.route(`**${opening}`, route => route.fulfill({ json:{slug:'qa-opening'} }));
  await page.route('**/jd-static-trial/qa/**', async route => {
    const filename = new URL(route.request().url()).pathname.split('/').pop()!;
    if (filename === 'index.html') {
      const template = await readFile(path.join(assets, 'template.html'), 'utf8');
      return route.fulfill({ contentType:'text/html; charset=utf-8', body:template.replaceAll('{{TITLE}}','Vị trí thử nghiệm').replaceAll('{{SLUG}}','qa-opening').replaceAll('{{JD}}',sample) });
    }
    if (filename === 'jd.css' || filename === 'apply.js') return route.fulfill({ path:path.join(assets,filename), contentType:filename.endsWith('.css') ? 'text/css' : 'text/javascript' });
    return route.fulfill({ status:204 });
  });
});

test('static JD keeps form minimal, validates, preserves retry input and submits multipart', async ({ page }) => {
  let posts = 0;
  await page.route(`**${opening}applications/`, async route => {
    posts++;
    const body = route.request().postData()!;
    expect(body).toContain('name="full_name"');
    expect(body).toContain('name="cv"');
    expect(body).toContain('name="consent"');
    expect(body).not.toContain('name="email"');
    return posts === 1 ? route.fulfill({ status:400,json:{errors:{cv:['CV chưa hợp lệ.']}} }) : route.fulfill({ status:201,json:{detail:'Đã nhận hồ sơ ứng tuyển.'} });
  });
  await page.goto(trial);
  await expect(page.getByRole('button',{name:'Gửi hồ sơ'})).toBeEnabled();
  await expect(page.locator('iframe')).toHaveCount(0);
  await expect(page.locator('input')).toHaveCount(3);
  await page.getByRole('link',{name:'Ứng tuyển',exact:true}).click();
  await page.getByLabel('Họ tên').fill('Ứng viên thử nghiệm');
  await page.locator('[name=cv]').setInputFiles({name:'cv.exe',mimeType:'application/octet-stream',buffer:Buffer.from('fake')});
  await page.getByRole('checkbox').check();
  await page.getByRole('button',{name:'Gửi hồ sơ'}).click();
  await expect(page.getByRole('alert')).toContainText('CV phải là PDF, DOC hoặc DOCX.');
  expect(posts).toBe(0);
  await page.locator('[name=cv]').setInputFiles({name:'cv.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\nsynthetic')});
  await page.getByRole('button',{name:'Gửi hồ sơ'}).click();
  await expect(page.getByRole('alert')).toContainText('CV chưa hợp lệ.');
  await expect(page.getByLabel('Họ tên')).toHaveValue('Ứng viên thử nghiệm');
  await page.getByRole('button',{name:'Gửi hồ sơ'}).click();
  await expect(page.getByRole('heading',{name:'Đã nhận hồ sơ'})).toBeVisible();
  expect(posts).toBe(2);
});

test('closed opening prevents submission; failed availability can retry', async ({ page }) => {
  let attempts = 0;
  await page.route(`**${opening}`, route => { attempts++; return attempts === 1 ? route.abort() : route.fulfill({status:404,json:{detail:'Không tìm thấy.'}}); });
  await page.goto(trial);
  await expect(page.getByRole('button',{name:'Gửi hồ sơ'})).toBeDisabled();
  await page.getByRole('button',{name:'Thử lại',exact:true}).click();
  await expect(page.getByRole('status')).toContainText('Tin không còn nhận hồ sơ.');
  await expect(page.getByRole('button',{name:'Gửi hồ sơ'})).toBeDisabled();
});

test('static template fits desktop and mobile and uses no remote resources', async ({ page }) => {
  const requests:string[] = [];
  page.on('request', request => requests.push(request.url()));
  for (const width of [1440,390]) {
    await page.setViewportSize({width,height:900});
    await page.goto(trial);
    await expect(page.getByRole('button',{name:'Gửi hồ sơ'})).toBeEnabled();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
    await expect(page.getByRole('heading',{name:'Nội dung HR'})).toBeVisible();
  }
  expect(requests.every(url => new URL(url).hostname === '127.0.0.1')).toBeTruthy();
});
