import { test, expect } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'

async function login(page:any,baseURL:string) {
  if(new URL(baseURL).port!=='4197')throw Error('QA only')
  const fixture=JSON.parse(fs.readFileSync(path.join(process.env.CRM_QA_FIXTURES!,'cpqc-fixture.json'),'utf8'))
  await page.route('**/api/v1/crm/campaigns/reset-progress/?*',r=>r.fulfill({json:{accounts:[{uuid:'source-1',name:'QA source',account_id:'act_123',covered_days:1,expected_days:3,covered_from:'2026-12-01',covered_to:'2026-12-01',coverage_complete:false},{uuid:'source-2',name:'Missing source',account_id:'act_456',covered_days:0,expected_days:3,covered_from:null,covered_to:null,coverage_complete:false}]}}))
  await page.goto(`/crm/reports?report_source=facebook_sheet&team=${fixture.team}&from=2026-12-01&to=2026-12-31`)
  await page.getByLabel('Tài khoản',{exact:true}).fill('ceo.demo')
  await page.getByLabel('Mật khẩu',{exact:true}).fill(process.env.E2E_DEMO_PASSWORD!)
  await page.getByRole('button',{name:'Đăng nhập MRERP',exact:true}).click()
}
const initial={uuid:'qa-batch',status:'collecting',expected:3,fetched:1,published:1,from:'2026-12-01',to:'2026-12-31',retry_at:null,error:'',error_code:''}

test('Backend progress survives reload; closed panel publishes only after ready',async({page,baseURL})=>{
  let batch:any=null, starts=0,publishes=0
  await page.route('**/api/v1/crm/campaigns/collections/?*',r=>r.fulfill({json:{collection:batch}}))
  await page.route('**/api/v1/crm/campaigns/collections/',r=>{starts++;batch={...initial};return r.fulfill({status:202,json:batch})})
  await page.route('**/api/v1/crm/campaigns/collections/*/action/',r=>{expect(r.request().postDataJSON().action).toBe('publish');publishes++;batch={...batch,status:'complete',published:3};return r.fulfill({json:batch})})
  await login(page,baseURL!)
  await page.getByRole('button',{name:'Dữ liệu',exact:true}).click()
  await expect(page.getByText('Có dữ liệu 1/2')).toBeVisible()
  await page.getByRole('button',{name:'Lấy dữ liệu mới',exact:true}).click()
  await expect(page.getByText('đã lấy 1/3 tài khoản',{exact:false})).toBeVisible()
  await page.reload()
  await expect(page.getByRole('region',{name:'Cập nhật chi phí Facebook'})).toHaveCount(0)
  expect(starts).toBe(1);expect(publishes).toBe(0)
  batch={...batch,status:'ready',fetched:3}
  await expect.poll(()=>publishes,{timeout:12000}).toBe(1)
  await page.getByRole('button',{name:'Dữ liệu',exact:true}).click()
  await expect(page.getByText('Đã công bố',{exact:false})).toBeVisible()
  await expect(page.locator('table').first()).toBeVisible()
  expect(starts).toBe(1)
})

test('Blocked source does not retry by itself; panel stays compact and closable',async({page,baseURL})=>{
  let batch:any={...initial,status:'blocked',error:'Token nguồn hết hạn hoặc không hợp lệ.',error_code:'token'},actions:string[]=[]
  await page.route('**/api/v1/crm/campaigns/collections/?*',r=>r.fulfill({json:{collection:batch}}))
  await page.route('**/api/v1/crm/campaigns/collections/*/action/',r=>{const action=r.request().postDataJSON().action;actions.push(action);batch={...batch,status:action==='pause'?'paused':'collecting',error:''};return r.fulfill({json:batch})})
  await login(page,baseURL!)
  await expect(page.getByRole('region',{name:'Cập nhật chi phí Facebook'})).toHaveCount(0)
  await page.getByRole('button',{name:'Dữ liệu',exact:true}).click()
  await expect(page.getByRole('alert')).toContainText('Token nguồn hết hạn')
  expect(actions).toEqual([])
  await page.getByRole('button',{name:'Tiếp tục',exact:true}).click()
  await page.getByRole('button',{name:'Tạm dừng',exact:true}).click()
  expect(actions).toEqual(['resume','pause'])
  await page.keyboard.press('Escape')
  await expect(page.getByRole('region',{name:'Cập nhật chi phí Facebook'})).toHaveCount(0)
  await page.setViewportSize({width:390,height:844})
  await page.getByRole('button',{name:'Dữ liệu',exact:true}).click()
  const box=await page.getByRole('region',{name:'Cập nhật chi phí Facebook'}).boundingBox()
  expect(box!.width).toBeLessThanOrEqual(390)
  await page.getByRole('button',{name:'Đóng',exact:true}).click()
})
