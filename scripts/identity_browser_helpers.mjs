import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
export const base='http://127.0.0.1:4193'
export const folder=path.resolve(import.meta.dirname,'../tmp/identity-pilot')
const credentialPath=path.join(folder,'current-credentials.json')
export function savePassword(username,password) {
  const values=fs.existsSync(credentialPath)?JSON.parse(fs.readFileSync(credentialPath,'utf8')):{}
  values[username]=password; fs.writeFileSync(credentialPath,JSON.stringify(values,null,2))
}
export async function login(browser,username,next='/') {
  const values={...JSON.parse(fs.readFileSync(path.join(folder,'credentials.json'),'utf8')),...(fs.existsSync(credentialPath)?JSON.parse(fs.readFileSync(credentialPath,'utf8')):{})}
  const context=await browser.newContext()
  const page=await context.newPage()
  await page.goto(base+next)
  await page.getByRole('link',{name:'Đăng nhập bằng tài khoản công ty'}).click()
  await page.locator('#username').fill(username)
  await page.locator('#password').fill(values[username])
  await page.locator('#kc-login').click()
  await page.waitForLoadState('networkidle')
  if (await page.locator('#password-new').count()) {
    const password=crypto.randomBytes(24).toString('base64url')+'aA1!'
    await page.locator('#password-new').fill(password)
    await page.locator('#password-confirm').fill(password)
    await page.locator('button[type=submit],input[type=submit]').last().click()
    savePassword(username,password)
    await page.waitForLoadState('networkidle')
  }
  const response=await context.request.get(base+'/api/v1/auth/session/')
  const session=await response.json()
  if (!session.authenticated || session.username!==username || session.auth_method!=='oidc') throw Error('OIDC login failed for synthetic account '+username)
  return {context,page,session}
}
export async function request(context,url,method='GET',data,key) {
  const csrf=(await context.cookies(base)).find(c=>c.name==='mrerp_pilot_csrf')?.value
  try { return await context.request.fetch(base+url,{method,data,headers:{'X-CSRFToken':csrf||'','Idempotency-Key':key||crypto.randomUUID()}}) }
  catch { throw Error('Pilot HTTP transport failed; request headers omitted') }
}
export async function check(response,expected,label) {
  if (!expected.includes(response.status())) throw Error(label+': unexpected HTTP '+response.status())
}
