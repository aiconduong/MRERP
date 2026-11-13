// Explicit isolated QA target only. Never writes real employee credentials.
import { chromium } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

const credentials = JSON.parse(await readFile('../../../tmp/vps-qa/browser-credentials.json', 'utf8'));
assert.equal(credentials.username, 'isolated.browser');
const browser = await chromium.launch({headless:true});
const context = await browser.newContext({ignoreHTTPSErrors:true});
const page = await context.newPage();
try {
  await page.goto('https://localhost:4199/crm/orders');
  await page.getByLabel('Tài khoản', {exact:true}).fill(credentials.username);
  await page.getByLabel('Mật khẩu', {exact:true}).fill(credentials.password);
  await page.getByRole('button', {name:'Đăng nhập MRERP',exact:true}).click();
  await page.getByRole('heading', {name:'Đổi mật khẩu lần đầu'}).waitFor();
  await page.getByLabel('Mật khẩu hiện tại', {exact:true}).fill(credentials.password);
  await page.getByLabel('Mật khẩu mới', {exact:true}).fill(credentials.newPassword);
  await page.getByLabel('Nhập lại mật khẩu mới', {exact:true}).fill(credentials.newPassword);
  await page.getByRole('button', {name:'Lưu mật khẩu',exact:true}).click();
  await page.getByRole('link', {name:'Về MRERP',exact:true}).waitFor();
  const crm = await page.request.get('https://localhost:4199/api/v1/crm/context/');
  assert.equal(crm.status(),200);
  assert.equal((await crm.json()).role,'viewer');
  await page.goto('https://localhost:4199/');
  assert.equal((await (await page.request.get('https://localhost:4199/api/v1/auth/session/')).json()).authenticated,true);
  const cookie=(await context.cookies()).find(c=>c.name==='sessionid');
  assert.ok(cookie?.httpOnly && cookie.secure);
  assert.equal((await page.request.post('https://localhost:4199/api/v1/auth/logout/')).status(),403);
  assert.equal((await page.request.get('https://localhost:4199/api/v1/auth/debug/switch/')).status(),404);
  const csrf=(await context.cookies()).find(c=>c.name==='csrftoken').value;
  assert.equal((await page.request.post('https://localhost:4199/api/v1/auth/logout/',{headers:{'X-CSRFToken':csrf,'Origin':'https://localhost:4199'}})).status(),204);
  assert.equal((await (await page.request.get('https://localhost:4199/api/v1/auth/session/')).json()).authenticated,false);
  assert.notEqual((await page.request.get('https://localhost:4199/api/v1/crm/context/')).status(),200);
  const evidence={login:true,forcedPasswordChange:true,erpCrmSharedSession:true,secureHttpOnlyCookie:true,csrf:true,debugBlocked:true,logoutRevokesCRM:true};
  await writeFile('../../../tmp/vps-qa/browser-result.json',JSON.stringify(evidence,null,2));
  console.log(JSON.stringify(evidence));
} catch (error) {
  console.error(JSON.stringify({headings:await page.locator('h1,h2').allTextContents(),alerts:await page.getByRole('alert').allTextContents()}));
  throw error;
} finally { await browser.close(); }
