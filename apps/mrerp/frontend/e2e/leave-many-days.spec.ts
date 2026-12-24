import { devices, expect, test, type Page } from '@playwright/test'
import { pickOption } from './helpers/dropdown'

// ADR-0162 (22/12/2026): a leave runs from one day to another; the other kinds stay on one day.
const { defaultBrowserType: _browser, ...iphone } = devices['iPhone 13']
test.use({ ...iphone, timezoneId: 'Asia/Ho_Chi_Minh', locale: 'vi-VN' })

const pending = { uuid: 'l1', kind: 'leave', start_date: '2026-12-28', end_date: '2026-12-30', start_period: 'pm', end_period: 'pm', reason: 'Việc gia đình', status: 'pending', status_label: 'Chờ duyệt', version: 1,
  requester_code: 'DEMO001', requester_name: 'Demo', approver_uuid: 'lead', approver_name: 'Leader Demo', hr_follower_uuid: 'hr', can_edit: true, can_review: false, created_at: '2026-12-22T01:00:00Z' }

async function openLeave(page: Page, rows: unknown[] = [], options: Record<string, unknown> = {}) {
  const sent: Record<string, unknown>[] = []
  await page.clock.setFixedTime(new Date('2026-12-22T10:00:00+07:00'))
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/v1/auth/session/') return route.fulfill({ json: { authenticated: true, username: 'demo', display_name: 'Demo', employee_code: 'DEMO001', employee_uuid: 'e1', capabilities: ['leave_domain.view_own_leave'] } })
    if (path === '/api/v1/leave/requests/approver-options/') return route.fulfill({ json: { route: 'team', approvers: [{ uuid: 'lead', employee_code: 'MRE010', display_name: 'Leader Demo' }], default_approver_uuid: 'lead', hr_followers: [{ uuid: 'hr', employee_code: 'MRE054', display_name: 'HR Demo' }], default_hr_follower_uuid: 'hr', ...options } })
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
  await expect(form.getByLabel('Buổi')).toHaveText('Cả ngày')
  await shot(page, '1-mot-ngay')
  await form.getByLabel('Từ ngày').fill('2026-12-24')
  await expect(form.getByLabel('Đến ngày')).toHaveValue('2026-12-24')
  await pickOption(page, form.getByLabel('Buổi'), 'Buổi sáng')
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
  await pickOption(page, form.getByLabel('Ngày đầu'), 'Chỉ buổi chiều')
  await pickOption(page, form.getByLabel('Ngày cuối'), 'Chỉ buổi sáng')
  await form.getByRole('button', { name: 'Gửi đơn' }).click()
  await expect.poll(() => sent.length).toBe(1)
  expect(sent[0]).toMatchObject({ start_date: '2026-12-24', end_date: '2026-12-25', start_period: 'pm', end_period: 'am' })
})

test('half a day still works, and a later start moves the end', async ({ page }) => {
  const sent = await openLeave(page), form = await newLeave(page)
  await form.getByLabel('Đến ngày').fill('2026-12-23')
  await form.getByLabel('Từ ngày').fill('2026-12-29')
  await expect(form.getByLabel('Đến ngày')).toHaveValue('2026-12-29')
  await pickOption(page, form.getByLabel('Buổi'), 'Buổi chiều')
  await form.getByRole('button', { name: 'Việc gia đình' }).click()
  await form.getByRole('button', { name: 'Gửi đơn' }).click()
  await expect.poll(() => sent.length).toBe(1)
  expect(sent[0]).toMatchObject({ start_date: '2026-12-29', end_date: '2026-12-29', start_period: 'pm', end_period: 'pm' })
})

test('editing a request of several days keeps its dates', async ({ page }) => {
  const sent = await openLeave(page, [pending])
  await page.getByRole('button', { name: 'Đơn của tôi' }).click()
  await page.getByRole('button', { name: 'Sửa', exact: true }).first().click()
  const form = page.getByRole('dialog')
  await expect(form.getByLabel('Đến ngày')).toHaveValue('2026-12-30')
  await expect(form.getByLabel('Ngày đầu')).toHaveText('Chỉ buổi chiều')
  await form.getByRole('button', { name: 'Lưu' }).click()
  await expect.poll(() => sent.length).toBe(1)
  expect(sent[0]).toMatchObject({ start_date: '2026-12-28', end_date: '2026-12-30', start_period: 'pm', end_period: 'pm' })
})

test('ADR-0182: staff of a Team with no Leader send to the Trưởng nhóm', async ({ page }) => {
  const sent = await openLeave(page, [], { route: 'captain', approvers: [{ uuid: 'cap', employee_code: 'MRE020', display_name: 'Trưởng nhóm Demo' }], default_approver_uuid: 'cap' }), form = await newLeave(page)
  await form.getByLabel('Người duyệt').click()
  await expect(page.getByRole('listbox').getByRole('option')).toHaveText(['Trưởng nhóm Demo · Trưởng nhóm'])
  await page.keyboard.press('Escape')
  await shot(page, '3-truong-nhom')
  await form.getByRole('button', { name: 'Việc gia đình' }).click()
  await form.getByRole('button', { name: 'Gửi đơn' }).click()
  await expect.poll(() => sent.length).toBe(1)
  expect(sent[0]).toMatchObject({ approver_uuid: 'cap' })
})

test('ADR-0182: the Trưởng nhóm opens on Cần duyệt and approves', async ({ page }) => {
  const row = { ...pending, requester_code: 'MRE007', requester_name: 'Nhân sự Demo', approver_uuid: 'e1', hr_follower_uuid: 'hr', can_edit: false, can_review: true }
  const sent = await openLeave(page, [row], { route: 'ceo', reviews_team: true })
  await expect(page.getByRole('button', { name: /^Cần duyệt/ })).toHaveAttribute('aria-pressed', 'true')
  await shot(page, '4-can-duyet')
  await page.getByRole('button', { name: 'Duyệt', exact: true }).first().click()
  await expect.poll(() => sent.length).toBe(1)
  expect(sent[0]).toMatchObject({ decision: 'approved' })
})

test('editing a request sent to an approver no longer offered picks the new one', async ({ page }) => {
  const sent = await openLeave(page, [{ ...pending, approver_uuid: 'ceo' }], { route: 'captain' })
  await page.getByRole('button', { name: 'Đơn của tôi' }).click()
  await page.getByRole('button', { name: 'Sửa', exact: true }).first().click()
  await page.getByRole('dialog').getByRole('button', { name: 'Lưu' }).click()
  await expect.poll(() => sent.length).toBe(1)
  expect(sent[0]).toMatchObject({ approver_uuid: 'lead' })
})
