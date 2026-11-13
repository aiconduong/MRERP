// Local pilot only. Credentials and browser artifacts remain in ignored tmp/.
import { chromium } from '../apps/mrerp/frontend/node_modules/playwright-core/index.mjs'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
const root = path.resolve(import.meta.dirname, '..')
const folder = path.join(root, 'tmp/identity-pilot')
const initial = JSON.parse(fs.readFileSync(path.join(folder, 'credentials.json'), 'utf8'))
const currentPath = path.join(folder, 'current-credentials.json')
const current = fs.existsSync(currentPath) ? JSON.parse(fs.readFileSync(currentPath,'utf8')) : {}
const browser = await chromium.launch({headless:true})
const context = await browser.newContext({viewport:{width:1440,height:1000}})
const page = await context.newPage()
const username = process.env.PILOT_USERNAME || 'ceo.pilot'
try {
  await page.goto('http://127.0.0.1:4193/crm/orders')
  await page.getByRole('link',{name:'Đăng nhập bằng tài khoản công ty'}).click()
  await page.locator('#username').fill(username)
  await page.locator('#password').fill(current[username] || initial[username])
  await page.locator('#kc-login').click()
  await page.waitForLoadState('networkidle')
  if (await page.locator('#password-new').count()) {
    const password = crypto.randomBytes(24).toString('base64url')+'aA1!'
    await page.locator('#password-new').fill(password)
    await page.locator('#password-confirm').fill(password)
    await page.locator('button[type=submit],input[type=submit]').last().click()
    current[username]=password
    fs.writeFileSync(currentPath,JSON.stringify(current,null,2))
    await page.waitForLoadState('networkidle')
  }
  // Keycloak's default profile may require completion for a newly company-issued account.
  if (await page.locator('#lastName').count()) {
    await page.locator('#firstName').fill('Nhân sự')
    await page.locator('#lastName').fill('Pilot')
    if (await page.locator('#email').count()) await page.locator('#email').fill(username+'@example.invalid')
    await page.locator('button[type=submit],input[type=submit]').last().click()
    await page.waitForLoadState('networkidle')
  }
  const response=await context.request.get('http://127.0.0.1:4193/api/v1/auth/session/')
  const data=await response.json()
  console.log(JSON.stringify({status:response.status(),authenticated:data.authenticated,username:data.username,method:data.auth_method,debug:data.debug_available,path:new URL(page.url()).pathname}))
  if (!data.authenticated) {
    console.log((await page.locator('body').innerText()).slice(0,1300))
    throw new Error('Pilot login failed')
  }
  if (data.debug_available || data.auth_method!=='oidc') throw new Error('Unsafe pilot mode')
  await page.screenshot({path:path.join(folder,'pilot-crm.png'),fullPage:true})
  await page.goto('http://127.0.0.1:4193/')
  await page.waitForLoadState('networkidle')
  await page.screenshot({path:path.join(folder,'pilot-erp.png'),fullPage:true})
  await page.setViewportSize({width:390,height:844})
  await page.screenshot({path:path.join(folder,'pilot-mobile.png'),fullPage:true})
  const cookies=await context.cookies('http://127.0.0.1:4193')
  const csrf=cookies.find(c=>c.name==='mrerp_pilot_csrf')?.value
  const debug=await context.request.post('http://127.0.0.1:4193/api/v1/auth/debug/switch/',{headers:{'X-CSRFToken':csrf},data:{username:'ceo.demo'}})
  console.log('Direct debug endpoint:',debug.status())
  if (username==='ceo.pilot') {
    const fixturePath=path.join(folder,'document-fixture.json')
    const content=Buffer.from('%PDF-1.4\n% Synthetic MRERP pilot restore check\n%%EOF\n')
    if (!fs.existsSync(fixturePath)) {
      if (process.env.RESTORE_VERIFY) throw Error('Restore fixture metadata missing')
      const uploaded=await context.request.post('http://127.0.0.1:4193/api/v1/documents/documents/',{headers:{'X-CSRFToken':csrf},multipart:{title:'Tài liệu giả kiểm tra khôi phục',scope:'company',attachments:{name:'pilot-restore.pdf',mimeType:'application/pdf',buffer:content}}})
      if (uploaded.status()!==201) throw Error('Fixture upload failed: '+uploaded.status())
      fs.writeFileSync(fixturePath,JSON.stringify({download:(await uploaded.json()).versions[0].files[0].download_url,hash:crypto.createHash('sha256').update(content).digest('hex')}))
    }
    const fixture=JSON.parse(fs.readFileSync(fixturePath,'utf8'))
    const downloaded=await context.request.get('http://127.0.0.1:4193'+fixture.download)
    if (downloaded.status()!==200 || crypto.createHash('sha256').update(await downloaded.body()).digest('hex')!==fixture.hash) throw Error('Protected media restore mismatch')
    const orders=await context.request.get('http://127.0.0.1:4193/api/v1/crm/orders/')
    if (orders.status()!==200) throw Error('Restored CRM session bridge failed')
    console.log('Protected file checksum and CRM permission verified')
  }
  await context.storageState({path:path.join(folder,'browser-state.json')})
} finally { await browser.close() }
