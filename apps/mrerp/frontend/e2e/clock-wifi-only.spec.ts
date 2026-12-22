import { expect, test } from '@playwright/test'

// ADR-0154 "Chỉ cần wifi": HR lets one person clock in with the office wifi alone until a date.
test('HR cho một người chấm bằng wifi, xem lại được và tắt được', async ({ page }) => {
  const sent: any[] = []
  const person = { id: 'e1', full_name: 'Nhân viên Mẫu', employee_code: 'DEMO002', work_mode: 'office', department_name: 'Team A', devices: 1, devices_pending: 0, consent: true, wifi_only: false, wifi_only_reason: null as string | null, wifi_only_until: null as string | null }
  await page.route('**/api/**', async route => {
    const req = route.request(), path = new URL(req.url()).pathname
    if (path === '/api/v1/auth/session/') return route.fulfill({ json: { authenticated: true, username: 'hr', display_name: 'HR Demo', employee_code: 'DEMO001', capabilities: ['people_domain.view_hr_detail'] } })
    if (path === '/api/v1/attendance-clock/people/e1/wifi-only/') {
      const b = req.postDataJSON(); sent.push(b)
      Object.assign(person, { wifi_only: b.on, wifi_only_reason: b.on ? b.reason : null, wifi_only_until: b.on ? b.until : null })
      return route.fulfill({ json: { ok: true, wifi_only: b.on, until: b.until ?? null } })
    }
    if (path === '/api/v1/attendance-clock/people/') return route.fulfill({ json: [person] })
    if (path === '/api/v1/attendance-clock/devices/' || path === '/api/v1/attendance-clock/fix/') return route.fulfill({ json: [] })
    return route.fulfill({ status: 403, json: { detail: 'No fixture' } })
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Quản lý chấm công' }).click()
  await page.getByRole('button', { name: /^Nhân sự & thiết bị/ }).click()
  await page.getByRole('button', { name: 'Cho chấm bằng wifi' }).click()
  const box = page.getByRole('dialog')
  await expect(box.getByRole('button', { name: 'Lưu' })).toBeDisabled()
  await box.getByLabel('Lý do').fill('Máy hỏng Face ID')
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/hr-wifi.png` })
  await box.getByRole('button', { name: 'Lưu' }).click()
  await page.getByRole('button', { name: /^Chỉ cần wifi đến/ }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Tắt' }).click()
  await expect(page.getByRole('button', { name: 'Cho chấm bằng wifi' })).toBeVisible()
  expect(sent).toEqual([{ on: true, reason: 'Máy hỏng Face ID', until: expect.stringMatching(/^\d{4}-\d\d-\d\d$/) }, { on: false }])
})
