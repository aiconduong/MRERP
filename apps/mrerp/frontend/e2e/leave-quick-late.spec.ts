import { devices, expect, test, type Page } from '@playwright/test'

// ADR-0162 (22/12/2026): stuck on the road, the request goes out in as few taps as possible.
const { defaultBrowserType: _browser, ...iphone } = devices['iPhone 13']
test.use({ ...iphone, timezoneId: 'Asia/Ho_Chi_Minh', locale: 'vi-VN' })

const TRANG = { uuid: 'hr-54', employee_code: 'MRE054', display_name: 'Nguyễn Thị Huyền Trang' }, PHUONG = { uuid: 'hr-62', employee_code: 'MRE062', display_name: 'Phạm Kim Phương' }

async function openClock(page: Page, checkedIn = false, time = '08:05') {
  const sent: Record<string, unknown>[] = []
  await page.clock.setFixedTime(new Date(`2026-12-22T${time}:00+07:00`))
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/v1/auth/session/') return route.fulfill({ json: { authenticated: true, username: 'demo', display_name: 'Demo', employee_code: 'DEMO001', employee_uuid: 'e1', capabilities: ['leave_domain.view_own_leave'] } })
    if (path === '/api/v1/attendance-clock/status/') return route.fulfill({ json: {
      employee: { id: 'e1', name: 'Demo', code: 'DEMO001', work_mode: 'office' }, today: '2026-12-22', now_local: '2026-12-22 08:05:00',
      events: checkedIn ? [{ id: 'x', type: 'in', local_time: '08:00:00', status: 'ok', flags: [] }] : [],
      consent: { given: true, version: '1', text: '' },
      device: { label: 'iPhone Safari', method: 'ios', registered_at: null, passkey_at: null, has_passkey: true, reason: null, employee_has_approved: true, current_label: 'iPhone Safari', status: 'approved' },
      wifi: { required: true, configured: true, ok: false, verified: true, ip: '203.0.113.1', can_setup: false },
      next: 'in', checked_in: checkedIn, last_out: null, flag_text: {}, quick: false, selfie: false, can_review: false, can_view_team: false, exception: null } })
    if (path === '/api/v1/leave/requests/approver-options/') return route.fulfill({ json: { route: 'team', approvers: [{ uuid: 'lead', employee_code: 'MRE010', display_name: 'Leader Demo' }], default_approver_uuid: 'lead', hr_followers: [TRANG, PHUONG], default_hr_follower_uuid: TRANG.uuid } })
    if (path === '/api/v1/leave/requests/') {
      if (route.request().method() === 'POST') { sent.push(route.request().postDataJSON()); return route.fulfill({ status: 201, json: {} }) }
      return route.fulfill({ json: { count: 0, results: [] } })
    }
    return route.fulfill({ status: 403, json: { detail: 'No fixture' } })
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Mở menu' }).click()
  await page.getByRole('button', { name: 'Chấm công', exact: true }).click()
  return sent
}

test('late: two taps from Chấm công send a complete request', async ({ page }) => {
  const sent = await openClock(page)
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/1-cham-cong.png` })
  await page.getByRole('button', { name: 'Xin đến muộn' }).click()
  const form = page.getByRole('dialog')
  await expect(form.getByLabel('Ngày')).toHaveValue('2026-12-22')
  await expect(form.getByRole('spinbutton')).toHaveValue('20')
  await form.getByLabel('Hành chính nhân sự').click()
  await expect(page.getByRole('listbox').getByRole('option')).toHaveText([TRANG.display_name, PHUONG.display_name])
  await page.keyboard.press('Escape')
  const send = form.getByRole('button', { name: 'Gửi đơn' })
  await page.waitForTimeout(400)
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/2-den-muon.png` })
  await expect(send).toBeInViewport({ ratio: 1 })
  await send.click()
  await expect.poll(() => sent.length).toBe(1)
  expect(sent[0]).toMatchObject({ kind: 'late', start_date: '2026-12-22', end_date: '2026-12-22', late_minutes: 20, reason: 'Tắc đường, hỏng xe', approver_uuid: 'lead', hr_follower_uuid: TRANG.uuid })
})

test('early and out open with their own minutes and refuse fewer; another day can be picked', async ({ page }) => {
  const sent = await openClock(page)
  await page.getByRole('button', { name: 'Xin đến muộn' }).click()
  const form = page.getByRole('dialog'), minutes = form.getByRole('spinbutton'), send = form.getByRole('button', { name: 'Gửi đơn' })
  for (const [tab, preset, shot] of [['Về sớm', 30, '3-ve-som'], ['Ra ngoài', 15, '4-ra-ngoai']] as const) {
    await form.getByRole('button', { name: tab, exact: true }).click()
    await expect(minutes).toHaveValue(String(preset))
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${shot}.png` })
    await form.getByRole('button', { name: 'Việc cá nhân' }).click()
    await minutes.fill(String(preset - 1)); await send.click()
    expect(sent).toHaveLength(0)
  }
  await form.getByRole('button', { name: 'Về sớm', exact: true }).click()
  await form.getByLabel('Ngày').fill('2026-12-24')
  await form.getByRole('button', { name: 'Việc cá nhân' }).click()
  await send.click()
  await expect.poll(() => sent.length).toBe(1)
  expect(sent[0]).toMatchObject({ kind: 'early', start_date: '2026-12-24', late_minutes: 30 })
})

test('no late button once checked in', async ({ page }) => {
  await openClock(page, true)
  await expect(page.getByText('08:00', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Xin đến muộn' })).toHaveCount(0)
})

for (const [time, shown] of [['07:29', 0], ['07:30', 1], ['08:59', 1], ['09:00', 0]] as const) {
  test(`late button at ${time}: ${shown ? 'shown' : 'hidden'}`, async ({ page }) => {
    await openClock(page, false, time)
    await expect(page.getByText(time, { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Xin đến muộn' })).toHaveCount(shown)
  })
}

test('the button goes away at 09:00 without reloading', async ({ page }) => {
  await openClock(page, false, '08:59')
  await expect(page.getByRole('button', { name: 'Xin đến muộn' })).toBeVisible()
  await page.clock.setFixedTime(new Date('2026-12-22T09:00:00+07:00'))
  await expect(page.getByRole('button', { name: 'Xin đến muộn' })).toHaveCount(0, { timeout: 13000 })
})
