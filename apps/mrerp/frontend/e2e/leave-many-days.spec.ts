import { devices, expect, test, type Page } from '@playwright/test'

// ADR-0162 (22/12/2026): a leave runs from one day to another; the other kinds stay on one day.
const { defaultBrowserType: _browser, ...iphone } = devices['iPhone 13']
test.use({ ...iphone, timezoneId: 'Asia/Ho_Chi_Minh', locale: 'vi-VN' })

const pending = { uuid: 'l1', kind: 'leave', start_date: '2026-12-28', end_date: '2026-12-30', start_period: 'pm', end_period: 'pm', reason: 'Việc gia đình', status: 'pending', status_label: 'Chờ duyệt', version: 1,
  requester_code: 'DEMO001', requester_name: 'Demo', approver_uuid: 'lead', approver_name: 'Leader Demo', hr_follower_uuid: 'hr', can_edit: true, can_review: false, created_at: '2026-12-22T01:00:00Z' }

async function openLeave(page: Page, rows: unknown[] = []) {
  const sent: Record<string, unknown>[] = []
  await page.clock.setFixedTime(new Date('2026-12-22T10:00:00+07:00'))
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/v1/auth/session/') return route.fulfill({ json: { authenticated: true, username: 'demo', display_name: 'Demo', employee_code: 'DEMO001', employee_uuid: 'e1', capabilities: ['leave_domain.view_own_leave'] } })
    if (path === '/api/v1/leave/requests/approver-options/') return route.fulfill({ json: { route: 'team', approvers: [{ uuid: 'lead', employee_code: 'MRE010', display_name: 'Leader Demo' }], default_approver_uuid: 'lead', hr_followers: [{ uuid: 'hr', employee_code: 'MRE054', display_name: 'HR Demo' }], default_hr_follower_uuid: 'hr' } })
    if (path.startsWith('/api/v1/leave/requests/')) {
      if (route.request().method() !== 'GET') { sent.push(route.request().postDataJSON()); return route.fulfill({ status: 200, json: {} }) }
      return route.fulfill({ json: { count: rows.length, results: rows } })
    }
    return route.fulfill({ status: 403, json: { detail: 'No fixture' } })
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Mở menu' }).click()
  await page.getByRole('button', { name: 'Nghỉ & Công', exact: true }).click()
  return sent
}
async function newLeave(page: Page) {
  await page.getByRole('button', { name: 'Xin phép', exact: true }).click()
  return page.getByRole('dialog')
}
const shot = (page: Page, name: string) => process.env.SHOTS ? page.waitForTimeout(400).then(() => page.screenshot({ path: `${process.env.SHOTS}/${name}.png` })) : null

test('a leave over several days sends both dates', async ({ page }) => {
  const sent = await openLeave(page), form = await newLeave(page)
  await expect(form.getByLabel('Buổi')).toHaveValue('all')
  await shot(page, '1-mot-ngay')
  await form.getByLabel('Từ ngày').fill('2026-12-24')
  await expect(form.getByLabel('Đến ngày')).toHaveValue('2026-12-24')
  await form.getByLabel('Buổi').selectOption('am')
  await form.getByLabel('Đến ngày').fill('2026-12-26')
  await expect(form.getByLabel(/^Buổi/)).toHaveCount(0)
  await form.getByRole('button', { name: 'Việc gia đình' }).click()
  await shot(page, '2-nhieu-ngay')
  await form.getByRole('button', { name: 'Gửi đơn' }).click()
  await expect.poll(() => sent.length).toBe(1)
  expect(sent[0]).toMatchObject({ start_date: '2026-12-24', end_date: '2026-12-26', start_period: 'am', end_period: 'pm' })
})

test('first day from noon, last day until noon; an end before the start is refused', async ({ page }) => {
  const sent = await openLeave(page), form = await newLeave(page)
  await form.getByLabel('Từ ngày').fill('2026-12-24')
  await form.getByLabel('Đến ngày').fill('2026-12-20')
  await form.getByRole('button', { name: 'Việc gia đình' }).click()
  await form.getByRole('button', { name: 'Gửi đơn' }).click()
  await page.waitForTimeout(200)
  expect(sent).toHaveLength(0)
  await form.getByLabel('Đến ngày').fill('2026-12-25')
  await form.getByLabel('Ngày đầu').selectOption('pm')
  await form.getByLabel('Ngày cuối').selectOption('am')
  await form.getByRole('button', { name: 'Gửi đơn' }).click()
  await expect.poll(() => sent.length).toBe(1)
  expect(sent[0]).toMatchObject({ start_date: '2026-12-24', end_date: '2026-12-25', start_period: 'pm', end_period: 'am' })
})

test('half a day still works, and a later start moves the end', async ({ page }) => {
  const sent = await openLeave(page), form = await newLeave(page)
  await form.getByLabel('Đến ngày').fill('2026-12-23')
  await form.getByLabel('Từ ngày').fill('2026-12-29')
  await expect(form.getByLabel('Đến ngày')).toHaveValue('2026-12-29')
  await form.getByLabel('Buổi').selectOption('pm')
  await form.getByRole('button', { name: 'Việc gia đình' }).click()
  await form.getByRole('button', { name: 'Gửi đơn' }).click()
  await expect.poll(() => sent.length).toBe(1)
  expect(sent[0]).toMatchObject({ start_date: '2026-12-29', end_date: '2026-12-29', start_period: 'pm', end_period: 'pm' })
})

test('editing a request of several days keeps its dates', async ({ page }) => {
  const sent = await openLeave(page, [pending])
  await page.getByRole('button', { name: 'Sửa', exact: true }).first().click()
  const form = page.getByRole('dialog')
  await expect(form.getByLabel('Đến ngày')).toHaveValue('2026-12-30')
  await expect(form.getByLabel('Ngày đầu')).toHaveValue('pm')
  await form.getByRole('button', { name: 'Lưu' }).click()
  await expect.poll(() => sent.length).toBe(1)
  expect(sent[0]).toMatchObject({ start_date: '2026-12-28', end_date: '2026-12-30', start_period: 'pm', end_period: 'pm' })
})
