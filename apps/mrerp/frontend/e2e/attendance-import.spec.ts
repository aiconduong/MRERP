import { expect, test } from '@playwright/test'
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import path from 'node:path'

test('HR nhập Excel → Leader xem Team → Staff giữ dữ liệu riêng qua API', async ({ page }) => {
  // Create a synthetic fixture through the backend test helper, never real HR data.
  const root = path.resolve('../../..')
  const localPython = path.join(root, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')
  const python = process.env.E2E_PYTHON ?? (fs.existsSync(localPython) ? localPython : 'python')
  const file = path.join(root, 'tmp/attendance-e2e-fixture.xlsx')
  execFileSync(python, ['-c', "import django; django.setup(); from leave_domain.test_attendance_import import fixture_bytes; from pathlib import Path; Path('tmp').mkdir(exist_ok=True); Path('tmp/attendance-e2e-fixture.xlsx').write_bytes(fixture_bytes())"], { cwd: root, env: { ...process.env, PYTHONPATH: path.join(root, 'apps/mrerp/backend'), DJANGO_SETTINGS_MODULE: 'config.settings' } })
  await page.goto('/')
  await page.getByLabel('Tài khoản', { exact: true }).fill('hr.demo')
  await page.getByLabel('Mật khẩu', { exact: true }).fill(process.env.E2E_DEMO_PASSWORD ?? 'Playwright-Only-1234!')
  await page.getByRole('button', { name: 'Đăng nhập MRERP' }).click()
  await page.getByRole('button', { name: 'Nghỉ & Công', exact: true }).click()
  await page.getByLabel('Team bảng công', {exact:true}).selectOption({label:'Alpha'})
  await page.getByLabel('Tháng bảng công Team').fill('2026-09')
  await page.getByRole('button',{name:'Nhập Excel tháng',exact:true}).click()
  await page.getByLabel('File bảng công',{exact:true}).setInputFiles(file)
  await page.getByRole('button',{name:'Xem trước',exact:true}).click()
  await expect(page.getByRole('heading',{name:'Kiểm tra bảng công'})).toBeVisible()
  const first=page.getByLabel('Ghép mã 00001')
  if(await first.count()) await first.selectOption(await first.locator('option').filter({hasText:'STF01'}).getAttribute('value')??'')
  const replace=page.getByRole('checkbox',{name:/Tôi xác nhận thay thế/})
  if(await replace.count()) await replace.check()
  await page.getByRole('button',{name:'Đăng bảng công',exact:true}).click()
  await expect(page.locator('.unified-notice')).toContainText('Đã đăng bảng công')
  await expect(page.getByRole('button',{name:'Xem file HR',exact:true})).toBeVisible()
  for(const persona of ['leader.demo','staff.demo']) {
    await page.getByLabel('Xem theo vai trò debug').selectOption(persona)
    await expect(page.getByLabel('Xem theo vai trò debug')).toHaveValue(persona)
    await expect(page.getByLabel('Xem theo vai trò debug')).toBeEnabled()
    await page.getByRole('button',{name:'Nghỉ & Công',exact:true}).click()
    await page.getByLabel('Tháng bảng công Team').fill('2026-09')
    await expect(page.locator('.unified-month-grid')).toContainText('Nguyễn Minh Anh')
    await expect(page.getByRole('button',{name:'Đăng bảng công',exact:true})).toHaveCount(0)
    const data=await (await page.request.get('/api/v1/leave/actual-attendance/?month=2026-09')).json()
    expect(data.employees.map((e:{name:string})=>e.name)).toContain('Nguyễn Minh Anh')
    expect(data.employees.map((e:{name:string})=>e.name)).not.toContain('Phạm Ngọc Mai')
    if(persona==='staff.demo') {
      await page.getByText('Công của tôi đã cập nhật',{exact:true}).click()
      const day=page.getByRole('button',{name:'Nguyễn Minh Anh, ngày 2026-09-07, 0,5 công',exact:true})
      await day.click()
      await expect(page.locator('.actual-detail')).toContainText('08:00 → 12:00')
      await expect(page.locator('.actual-detail')).toContainText('3,48')
      await page.getByRole('button',{name:'Đóng chi tiết',exact:true}).click()
      await expect(day).toBeFocused()
    }
  }
})
