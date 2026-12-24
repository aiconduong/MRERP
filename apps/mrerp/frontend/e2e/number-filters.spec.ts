import { expect, test, type Page } from '@playwright/test'

// ADR-0191: the number on a filter is the number of rows it lists; a person first sees who of their Team is in today.
test.use({ timezoneId: 'Asia/Ho_Chi_Minh', locale: 'vi-VN', viewport: { width: 1440, height: 900 } })
const leave = (i: number, o: object) => ({ uuid: `l${i}`, kind: 'leave', start_date: '2026-12-24', end_date: '2026-12-24', start_period: 'am', end_period: 'pm', reason: 'x', status: 'approved', status_label: 'Đã duyệt', version: 1, requester_code: `DEMO00${i}`,
  requester_name: `Demo ${i}`, can_edit: false, can_review: true, created_at: `2026-12-2${i % 4}T01:00:00Z`, ...o })
const requests = [leave(5, { status: 'pending', status_label: 'Chờ duyệt', start_date: '2026-12-28', end_date: '2026-12-28' }), leave(2, {}), leave(3, { kind: 'late', late_minutes: 20 }),
  leave(3, { uuid: 'l3b', kind: 'late', late_minutes: 20, start_date: '2026-12-10', end_date: '2026-12-10' }), leave(4, { kind: 'early', late_minutes: 30 })]
const person = (i: number, job_title: string, employment_status: string) => ({ uuid: `e${i}`, employee_code: `DEMO00${i}`, display_name: `Demo ${i}`, team: 't1', team_name: 'Team Demo', job_title, employment_status, employment_status_label: employment_status, rank: 'staff', has_account: true, joined_on: '2025-01-01' })
const people = [person(1, 'Ads Google', 'official'), person(2, 'Test', 'official'), person(3, 'Test', 'probation'), person(4, 'Kế toán', 'paused')]
const mate = (i: number, state: string, off: string | null) => ({ id: `e${i}`, name: `Demo ${i}`, code: `DEMO00${i}`, team_ids: ['t1'], me: i === 1, state, off, remote: false })

async function open(page: Page, menu: string, capabilities: string[], rank: string) {
  await page.clock.setFixedTime(new Date('2026-12-24T10:00:00+07:00'))
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname, list = (results: unknown[]) => route.fulfill({ json: { count: results.length, next: null, previous: null, results } })
    if (path.endsWith('/auth/session/')) return route.fulfill({ json: { authenticated: true, username: 'demo', display_name: 'Demo', employee_code: 'DEMO001', employee_uuid: 'e1', rank, capabilities } })
    if (path.endsWith('/leave/requests/')) return list(rank === 'staff' ? [] : requests)
    if (path.endsWith('/team-today/')) return route.fulfill({ json: { date: '2026-12-24', teams: [{ id: 't1', name: 'Team Demo' }], people: [mate(1, 'in', null), mate(2, 'off', 'all'), mate(3, 'off', 'pm'), mate(4, 'wait', null)] } })
    if (path.endsWith('/people/employees/')) return list(people)
    if (path.endsWith('/people/teams/')) return list([{ uuid: 't1', code: 'T1', name: 'Team Demo' }])
    if (path.endsWith('/leaders/')) return route.fulfill({ json: [] })
    return route.fulfill({ status: 403, json: { detail: 'No fixture' } })
  })
  await page.goto('/')
  await page.getByRole('button', { name: menu, exact: true }).click()
}

test('Nghỉ phép: each card lists as many requests as it says', async ({ page }) => {
  await open(page, 'Nghỉ & Công', ['leave_domain.review_team_leave_request'], 'leader')
  const cards = page.getByRole('group', { name: 'Lọc đơn' }), rows = page.locator('tbody tr')
  for (const [name, count] of [['Chờ bạn duyệt', 1], ['Nghỉ hôm nay', 1], ['Đến muộn hôm nay', 1], ['Về sớm hôm nay', 1], ['Tất cả đơn', 5]] as const) {
    const card = cards.getByRole('button', { name: new RegExp(`^${name}`) })
    await card.click()
    await expect(card).toHaveAttribute('aria-pressed', 'true')
    await expect(card.locator('b')).toHaveText(String(count))
    await expect(rows).toHaveCount(count)
    await expect(page.getByLabel('Trạng thái', { exact: true })).toHaveCount(name === 'Tất cả đơn' ? 1 : 0)
  }
})

test('Nhân sự: status and position count within each other', async ({ page }) => {
  await open(page, 'Nhân sự', ['people_domain.view_employee'], 'leader')
  const status = page.getByRole('group', { name: 'Lọc theo trạng thái' }), job = page.getByRole('group', { name: 'Lọc theo vị trí' })
  await expect(status).toHaveText(/Tất cả4Chính thức2Thử việc1Mới vào 30 ngày0Tạm nghỉ, đã nghỉ1/)
  await job.getByRole('button', { name: /Tester/ }).click()
  await expect(status).toHaveText(/Tất cả2Chính thức1Thử việc1/)
  await status.getByRole('button', { name: /^Thử việc/ }).click()
  await expect(page.getByRole('region', { name: 'Danh bạ' }).getByText(/^Demo \d$/)).toHaveText(['Demo 3'])
  await job.getByRole('button', { name: /Tester/ }).click()
  await expect(job.getByRole('button', { name: /Tester/ })).toHaveAttribute('aria-pressed', 'false')
})

test('Team hôm nay opens first for staff', async ({ page }) => {
  await open(page, 'Nghỉ & Công', [], 'staff')
  await expect(page.getByRole('button', { name: 'Team hôm nay' })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('group', { name: 'Lọc Team hôm nay' }).getByRole('button', { name: /^Nghỉ/ }).click()
  await expect(page.getByRole('listitem').filter({ hasText: 'Demo' })).toHaveCount(2)
  await expect(page.getByText('Nghỉ buổi chiều')).toBeVisible()
})
