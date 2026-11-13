import { expect, test } from '@playwright/test'
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import path from 'node:path'

// HR month import (ADR-0039): one synthetic workbook, mapped once by HR, then each
// persona reads only its own scope. Never real HR data.
test('HR nhập Excel công tháng → Leader xem Team → Staff giữ dữ liệu riêng qua API', async ({ page }) => {
  const root = path.resolve('../../..')
  const localPython = path.join(root, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')
  const python = process.env.E2E_PYTHON ?? (fs.existsSync(localPython) ? localPython : 'python')
  const file = path.join(root, 'tmp/attendance-month-e2e.xlsx')
  execFileSync(python, ['-c', "import django; django.setup(); from leave_domain.test_hr_month import monthly_file; from pathlib import Path; Path('tmp').mkdir(exist_ok=True); Path('tmp/attendance-month-e2e.xlsx').write_bytes(monthly_file())"], { cwd: root, env: { ...process.env, PYTHONPATH: path.join(root, 'apps/mrerp/backend') } })

  await page.goto('/')
  await page.getByLabel('Tài khoản', { exact: true }).fill('hr.demo')
  await page.getByLabel('Mật khẩu', { exact: true }).fill(process.env.E2E_DEMO_PASSWORD ?? 'Playwright-Only-1234!')
  await page.getByRole('button', { name: 'Đăng nhập MRERP' }).click()
  await page.getByRole('button', { name: 'Nghỉ & Công', exact: true }).click()
  await page.getByLabel('Tháng bảng công Team').fill('2026-09')
  await page.getByLabel('Nhập Excel công tháng').setInputFiles(file)

  // The synthetic row 001 has no saved mapping: HR maps it to the Staff persona once.
  const mapping = page.getByLabel('Ghép nhân sự 001')
  await expect(mapping).toBeVisible()
  await mapping.selectOption(await mapping.locator('option', { hasText: 'STF01' }).getAttribute('value') ?? '')
  const done = page.getByRole('button', { name: 'Xong', exact: true })
  if (await done.isVisible()) await done.click()
  await page.getByRole('button', { name: 'Nhập 1 người đã ghép', exact: true }).click()
  await expect.poll(async () => {
    const data = await (await page.request.get('/api/v1/leave/actual-attendance/?month=2026-09')).json()
    return (data.employees ?? []).map((e: { name: string }) => e.name)
  }).toContain('Nguyễn Minh Anh')

  for (const persona of ['leader.demo', 'staff.demo']) {
    await page.getByLabel('Xem theo vai trò debug').selectOption(persona)
    await expect(page.getByLabel('Xem theo vai trò debug')).toHaveValue(persona)
    await expect(page.getByLabel('Xem theo vai trò debug')).toBeEnabled()
    await page.getByRole('button', { name: 'Nghỉ & Công', exact: true }).click()
    // Only HR may import.
    await expect(page.getByLabel('Nhập Excel công tháng')).toHaveCount(0)
    const data = await (await page.request.get('/api/v1/leave/actual-attendance/?month=2026-09')).json()
    const names = data.employees.map((e: { name: string }) => e.name)
    expect(names).toContain('Nguyễn Minh Anh')
    expect(names).not.toContain('Phạm Ngọc Mai')
  }
})
