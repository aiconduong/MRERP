import { test, expect } from '@playwright/test'
import { generateKeyPairSync, privateDecrypt, constants, createDecipheriv } from 'node:crypto'

const route='/crm/reports?report_source=facebook_sheet&team=team-1&from=2026-10-01&to=2026-10-14'
for (const mobile of [false,true]) test(`compact Facebook configuration ${mobile?'mobile':'desktop'}`,async({page,context})=>{
  if(mobile)await page.setViewportSize({width:390,height:844})
  const keys=generateKeyPairSync('rsa',{modulusLength:3072})
  const publicKey=keys.publicKey.export({format:'der',type:'spki'}).toString('base64')
  let allowed=true,saved=false
  await context.route('**/api/**',async r=>{
    const path=new URL(r.request().url()).pathname
    if(path.endsWith('/auth/session/'))return r.fulfill({json:{authenticated:true,username:'qa',display_name:'Thế Anh',capabilities:[],product_entitlements:[]}})
    if(path.endsWith('/crm/context/'))return r.fulfill({json:{employee_uuid:'person-1',role:'ads',team_uuid:'team-1',teams:[{uuid:'team-1',name:'EDU',code:'EDU'}],employees:[]}})
    if(path.endsWith('/crm/reports/'))return r.fulfill({json:{metrics:{count:0,value:'0',ad_cost:null},groups:{employee_uuid:[],employee_date:[],date:[],team_uuid:[]},definitions:''}})
    if(path.endsWith('/collections/'))return r.fulfill({json:{collection:null}})
    if(path.endsWith('/reset-progress/'))return r.fulfill({json:{accounts:[{uuid:'1',name:'EDU 1',covered_days:7,expected_days:14,coverage_complete:false,covered_from:'2026-10-01',covered_to:'2026-10-07'},{uuid:'2',name:'EDU 2',covered_days:0,expected_days:14,coverage_complete:false}]}})
    if(path.endsWith('/configuration/')){
      if(r.request().method()==='GET')return r.fulfill({json:{can_configure:allowed}})
      const body=r.request().postDataJSON()
      expect(r.request().postData()).not.toContain('QA_FAKE_TOKEN')
      if(body.action==='challenge')return r.fulfill({json:{nonce:'nonce',revision:'a'.repeat(64),actor:'person-1',source:'legacy',public_key:publicKey}})
      const env=body.envelope
      const key=privateDecrypt({key:keys.privateKey,oaepHash:'sha256',padding:constants.RSA_PKCS1_OAEP_PADDING},Buffer.from(env.key,'base64'))
      const encrypted=Buffer.from(env.ciphertext,'base64'),dec=createDecipheriv('aes-256-gcm',key,Buffer.from(env.iv,'base64'))
      dec.setAAD(Buffer.from('nonce'));dec.setAuthTag(encrypted.subarray(-16))
      const decoded=JSON.parse(Buffer.concat([dec.update(encrypted.subarray(0,-16)),dec.final()]).toString())
      expect(decoded.token).toBe('QA_FAKE_TOKEN_1234567890');saved=true
      return r.fulfill({json:{configured:true}})
    }
    return r.fulfill({status:403,json:{detail:'QA'}})
  })
  await page.goto(route)
  const toggle=page.getByRole('button',{name:'Dữ liệu',exact:true})
  await expect(page.locator('.report-refresh-panel')).toHaveCount(0)
  // The data panel lives in the "Đồng bộ & tỷ giá" menu, shown to Ads viewers (Leaders configure tokens on Cấu hình kết nối).
  await page.locator('.report-sync-menu > summary').click()
  await toggle.click()
  await expect(page.getByText('Có dữ liệu 1/2')).toBeVisible()
  await expect(page.getByText('Đủ kỳ 0/2 · Chi tiết')).toBeVisible()
  const token=page.getByLabel('Token Facebook',{exact:true})
  await token.fill('QA_FAKE_TOKEN_1234567890')
  await expect(token).toHaveAttribute('type','password')
  await page.getByRole('button',{name:'Hiện',exact:true}).click()
  await expect(token).toHaveAttribute('type','text')
  await page.keyboard.press('Escape');await toggle.click();await expect(token).toHaveValue('')
  await token.fill('QA_FAKE_TOKEN_1234567890')
  await page.getByRole('button',{name:'Kiểm tra & lưu token'}).click()
  await expect(page.getByText('Đã lưu kết nối.',{exact:true})).toBeVisible();expect(saved).toBe(true)
  await expect(token).toHaveValue('')
  expect(await page.evaluate(()=>JSON.stringify(localStorage)+JSON.stringify(sessionStorage))).not.toContain('QA_FAKE_TOKEN')
  await page.screenshot({path:`../../../tmp/token-implemented-${mobile?'mobile':'desktop'}.png`,fullPage:true})
  expect(await page.locator('.report-refresh-panel').evaluate(e=>e.getBoundingClientRect().right<=innerWidth)).toBe(true)
  allowed=false;await page.reload();await expect(page.locator('.report-refresh-panel')).toHaveCount(0)
  await page.locator('.report-sync-menu > summary').click();await toggle.click();await expect(token).toHaveCount(0)
})
