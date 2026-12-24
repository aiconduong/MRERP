import {expect,test} from '@playwright/test'
import { pickOption } from './helpers/dropdown'
import fs from 'node:fs'
import path from 'node:path'
import {execFileSync} from 'node:child_process'

test('HR xem và đăng XLSX nguyên ký hiệu; Staff đổi sheet, tải file gốc',async({page})=>{
 const root=path.resolve('../../..')
 const localPython=path.join(root,'.venv',process.platform==='win32'?'Scripts/python.exe':'bin/python')
 const python=process.env.E2E_PYTHON??(fs.existsSync(localPython)?localPython:'python')
 execFileSync(python,[path.join(root,'apps/mrerp/frontend/e2e/fixtures/team_board.py')],{cwd:root})
 await page.goto('/');await page.getByLabel('Tài khoản',{exact:true}).fill('hr.demo');await page.getByLabel('Mật khẩu',{exact:true}).fill(process.env.E2E_DEMO_PASSWORD??'Playwright-Only-1234!');await page.getByRole('button',{name:'Đăng nhập MRERP'}).click()
 const open=async()=>{await page.getByRole('button',{name:'Nghỉ & Công',exact:true}).click();await page.getByRole('button',{name:'Bảng công',exact:true}).click();await page.getByLabel('Tháng bảng công Team').fill('2026-11')}
 // Month source files are published through the board API (the UI imports numeric results); HR and Staff view them on the web.
 await open()
 const options=await (await page.request.get('/api/v1/leave/team-boards/options/')).json()
 const team=options.teams.find((t:{name:string})=>t.name==='Alpha')
 const headers={'X-CSRFToken':(await page.context().cookies()).find(c=>c.name==='csrftoken')!.value}
 const preview=await page.request.post('/api/v1/leave/team-boards/upload-preview/',{headers,multipart:{team_uuid:team.uuid,month:'2026-11',title:'Bảng công Excel nguyên ký hiệu',file:{name:'team-board-e2e.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:fs.readFileSync(path.join(root,'tmp/team-board-e2e.xlsx'))}}})
 expect(preview.status()).toBe(201)
 expect((await page.request.post(`/api/v1/leave/team-boards/${(await preview.json()).uuid}/publish/`,{headers,data:{}})).status()).toBe(200)
 await page.reload();await open();await pickOption(page, 'Team bảng công', 'Alpha')
 await expect(page.getByRole('region',{name:'Nội dung Excel bảng công'})).toContainText('=1+2');await expect(page.getByRole('region',{name:'Nội dung Excel bảng công'})).toContainText('x/2')
 await page.getByLabel('Xem theo vai trò debug').selectOption('staff.demo');await expect(page.getByLabel('Xem theo vai trò debug')).toHaveValue('staff.demo');await expect(page.getByLabel('Xem theo vai trò debug')).toBeEnabled();await open();await expect(page.getByRole('region',{name:'Nội dung Excel bảng công'})).toContainText('t3');await pickOption(page, 'Sheet bảng công', 'Ghi chú');await expect(page.getByRole('region',{name:'Nội dung Excel bảng công'})).toContainText('Dữ liệu minh họa, không tính công')
 await page.getByText('Lịch sử',{exact:true}).click();
 const href=await page.getByRole('link',{name:'Tải file gốc',exact:true}).getAttribute('href');const response=await page.request.get(href!);expect(response.status()).toBe(200);expect(await response.body()).toEqual(fs.readFileSync(path.join(root,'tmp/team-board-e2e.xlsx')))
 await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy()
})
