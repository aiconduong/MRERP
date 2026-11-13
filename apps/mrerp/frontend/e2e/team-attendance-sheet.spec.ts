import {expect,test} from '@playwright/test'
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
 await open();await page.getByLabel('Team bảng công').selectOption({label:'Alpha'});await page.getByRole('button',{name:'Nhập Excel tháng',exact:true}).click();await page.getByLabel('File bảng công',{exact:true}).setInputFiles(path.join(root,'tmp/team-board-e2e.xlsx'));await page.getByRole('button',{name:'Xem trước',exact:true}).click()
 await expect(page.getByRole('region',{name:'Nội dung Excel bảng công'})).toContainText('=1+2');await expect(page.getByRole('region',{name:'Nội dung Excel bảng công'})).toContainText('x/2');await page.getByRole('button',{name:'Đăng bảng công',exact:true}).click();await expect(page.locator('.unified-notice')).toContainText('Đã đăng bảng công');await expect(page.getByRole('heading',{name:'Bảng công',exact:true})).toBeVisible()
 await page.getByLabel('Xem theo vai trò debug').selectOption('staff.demo');await expect(page.getByLabel('Xem theo vai trò debug')).toHaveValue('staff.demo');await expect(page.getByLabel('Xem theo vai trò debug')).toBeEnabled();await open();await expect(page.getByRole('region',{name:'Nội dung Excel bảng công'})).toContainText('t3');await page.getByLabel('Sheet bảng công').selectOption({label:'Ghi chú'});await expect(page.getByRole('region',{name:'Nội dung Excel bảng công'})).toContainText('Dữ liệu minh họa, không tính công')
 await page.getByText('Lịch sử',{exact:true}).click();
 const href=await page.getByRole('link',{name:'Tải file gốc',exact:true}).getAttribute('href');const response=await page.request.get(href!);expect(response.status()).toBe(200);expect(await response.body()).toEqual(fs.readFileSync(path.join(root,'tmp/team-board-e2e.xlsx')))
 await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy()
})
