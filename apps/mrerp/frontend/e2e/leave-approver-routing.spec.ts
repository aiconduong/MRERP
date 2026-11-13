import {expect,test} from '@playwright/test'
import {chooseLeaveTime} from './helpers/leave-time'
import fs from 'node:fs'

for (const role of ['staff','leader','missing','failed'] as const) {
 test(`Người duyệt: ${role}`,async({page})=>{
  const leader=role==='leader', missing=role==='missing', failed=role==='failed'
  const person={uuid:'approver',employee_code:'DEMO002',display_name:leader?'CEO Demo':'Leader Demo'}
  const writes:unknown[]=[]
  await page.route('**/api/**',async route=>{
   const url=new URL(route.request().url())
   if(url.pathname==='/api/v1/auth/session/')return route.fulfill({json:{authenticated:true,employee_code:'DEMO001',display_name:'Người gửi Demo',capabilities:['leave_domain.view_team_attendance_board','leave_domain.submit_leave_request','leave_domain.view_own_leave_request',...(leader?['leave_domain.review_team_leave_request']:[])]}})
   if(url.pathname.endsWith('/approver-options/'))return route.fulfill(failed?{status:503,json:{detail:'Không tải được người duyệt.'}}:{json:{route:leader?'ceo':'team',approvers:missing?[]:[person],default_approver_uuid:missing?null:person.uuid}})
   if(url.pathname==='/api/v1/leave/requests/'){
    if(route.request().method()==='POST'){writes.push(route.request().postDataJSON());return route.fulfill({status:201,json:{uuid:'request'}})}
    return route.fulfill({json:{results:[],next:null}})
   }
   return route.fulfill({status:403,json:{detail:'No fixture'}})
  })
  await page.goto('/');await page.getByRole('button',{name:'Nghỉ & Công',exact:true}).click();await page.getByRole('button',{name:'Đơn của tôi',exact:true}).click()
  const select=page.getByRole('combobox',{name:'Người duyệt',exact:true})
  if(missing||failed){await expect(select).toBeDisabled();await expect(page.getByRole('button',{name:'Gửi đơn xin nghỉ'})).toBeDisabled();if(failed)await expect(page.getByRole('button',{name:'Thử lại',exact:true})).toBeVisible();return}
  await expect(select).toHaveValue('approver')
  await expect(select).toContainText(leader?'CEO Demo · CEO':'Leader Demo · Leader')
  await chooseLeaveTime(page,'2026-11-02')
  await page.getByLabel('Lý do nghỉ').fill('Nghỉ kiểm thử')
  if(!leader){fs.mkdirSync('.impeccable/review',{recursive:true});for(const width of [1440,390]){await page.setViewportSize({width,height:900});await page.screenshot({path:`.impeccable/review/leave-approver-${width}.png`,fullPage:true});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy()}}
  await page.getByRole('button',{name:'Gửi đơn xin nghỉ'}).click()
  await expect.poll(()=>writes.length).toBe(1)
  expect(writes[0]).toMatchObject({approver_uuid:'approver',start_date:'2026-11-02',reason:'Nghỉ kiểm thử'})
 })
}
