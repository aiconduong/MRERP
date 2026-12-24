import {expect,test} from '@playwright/test'
import { pickOption } from './helpers/dropdown'
import fs from 'node:fs'
import path from 'node:path'

test('File HR 60 nhân sự giữ ô gộp và định dạng, xem tới trang cuối',async({page})=>{
 test.skip(!process.env.E2E_ATTENDANCE_FILE,'Supply the local synthetic HR workbook')
 await page.goto('/');await page.getByLabel('Tài khoản',{exact:true}).fill('hr.demo');await page.getByLabel('Mật khẩu',{exact:true}).fill(process.env.E2E_DEMO_PASSWORD??'Playwright-Only-1234!');await page.getByRole('button',{name:'Đăng nhập MRERP'}).click()
 await page.getByRole('button',{name:'Nghỉ & Công',exact:true}).click();await expect(page.getByLabel('Team bảng công')).toBeVisible()
 // Exercise original-source compatibility separately from the unified numeric importer.
 const options=await (await page.request.get('/api/v1/leave/team-boards/options/')).json()
 const team=options.teams.find((t:{name:string})=>t.name==='Alpha')
 const csrf=(await page.context().cookies()).find(c=>c.name==='csrftoken')!.value
 const headers={'X-CSRFToken':csrf}
 const preview=await page.request.post('/api/v1/leave/team-boards/upload-preview/',{headers,multipart:{team_uuid:team.uuid,month:'2026-09',title:'Bảng nguồn minh họa 60 nhân sự',file:{name:path.basename(process.env.E2E_ATTENDANCE_FILE!),mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:fs.readFileSync(process.env.E2E_ATTENDANCE_FILE!)}}})
 expect(preview.status()).toBe(201)
 const item=await preview.json()
 expect((await page.request.post(`/api/v1/leave/team-boards/${item.uuid}/publish/`,{headers,data:{}})).status()).toBe(200)
 await page.getByRole('button',{name:'Nghỉ & Công',exact:true}).click();await pickOption(page, 'Team bảng công', 'Alpha');await page.getByLabel('Tháng bảng công Team').fill('2026-09')
 await expect(page.locator('.team-board-sheet td[colspan="16"]').first()).toContainText('BẢNG CHI TIẾT CHẤM CÔNG')
 await page.setViewportSize({width:1586,height:1000});await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:'../../../.impeccable/review/team-sheet-preview-desktop.png',fullPage:true})
 await page.getByLabel('Xem theo vai trò debug').selectOption('staff.demo');await expect(page.getByLabel('Xem theo vai trò debug')).toHaveValue('staff.demo');await expect(page.getByLabel('Xem theo vai trò debug')).toBeEnabled();await page.getByRole('button',{name:'Nghỉ & Công',exact:true}).click();await page.getByRole('button',{name:'Bảng công',exact:true}).click();await page.getByLabel('Tháng bảng công Team').fill('2026-09')
 await expect(page.getByRole('heading',{name:'Bảng công',exact:true})).toBeVisible();await expect(page.getByLabel('Trang bảng công',{exact:true})).toBeVisible();await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:'../../../.impeccable/review/team-sheet-staff-desktop.png',fullPage:true})
 await page.getByLabel('Trang bảng công',{exact:true}).selectOption('21');await expect(page.locator('.team-sheet-pagination')).toContainText('2101–2160');await expect(page.locator('.team-board-sheet tbody tr')).toHaveCount(60)
 await page.getByLabel('Trang bảng công',{exact:true}).selectOption('0');await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:'../../../.impeccable/review/team-sheet-staff-mobile.png',fullPage:true})
 await page.getByRole('button',{name:'Mở lớn',exact:true}).click();await page.getByRole('button',{name:'Phóng to bảng công'}).click();await expect(page.locator('.team-board-viewer-toolbar')).toContainText('125%');await pickOption(page, 'Sheet bảng công', 'Huong dan');await expect(page.locator('.team-sheet-pagination')).toContainText('1–10')
})
