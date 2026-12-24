import { expect, test, type Page } from '@playwright/test'

// User 03/12/2026: Nhân sự keeps "Danh bạ" and "Sơ đồ tổ chức". The "Team" tab moved into the chart (each person
// opens their profile; HR/CEO manage Teams and Leaders there), "Nhật ký" is gone, and a Staff sees only their Team
// (the server filters; this test mocks what it returns).
const person = (uuid: string, name: string, team: string | null, extra: Record<string, unknown> = {}) => ({
  uuid, employee_code: uuid.toUpperCase(), display_name: name, team, team_name: team === 'alpha' ? 'Alpha' : team === 'beta' ? 'Beta' : '',
  rank: 'staff', job_title: 'Ads Facebook', employment_status: 'official', employment_status_label: 'Chính thức', ...extra,
})
const teams = [{ uuid: 'alpha', code: 'ALPHA', name: 'Alpha' }, { uuid: 'beta', code: 'BETA', name: 'Beta' }]
const everyone = [
  person('ceo1', 'Nguyễn CEO', null, { rank: 'ceo' }),
  person('ld1', 'Lê Leader', 'alpha', { rank: 'leader' }),
  person('st1', 'Trần Staff', 'alpha', { employment_status: 'probation', employment_status_label: 'Thử việc' }),
  person('st2', 'Phạm Beta', 'beta'),
]

async function mock(page: Page, role: 'ceo' | 'staff') {
  const caps = role === 'ceo'
    ? ['people_domain.add_employee', 'people_domain.change_employee', 'people_domain.manage_organization', 'people_domain.manage_membership', 'people_domain.view_people_audit', 'people_domain.import_export_employee']
    : []
  const visible = role === 'ceo' ? everyone : everyone.filter((item) => item.team === 'alpha')
  const visibleTeams = role === 'ceo' ? teams : teams.slice(0, 1)
  await page.context().route('**/api/**', (route) => {
    const url = new URL(route.request().url())
    const p = url.pathname
    if (p.endsWith('/auth/session/')) return route.fulfill({ json: { authenticated: true, username: role, employee_uuid: role === 'ceo' ? 'ceo1' : 'st1', display_name: 'QA', capabilities: caps, product_entitlements: ['mrerp'] } })
    if (p === '/api/v1/people/employees/') return route.fulfill({ json: { count: visible.length, next: null, previous: null, results: visible, status_counts: { all: visible.length, official: 3, probation: 1 } } })
    if (p === '/api/v1/people/teams/') return route.fulfill({ json: { count: visibleTeams.length, next: null, previous: null, results: visibleTeams } })
    if (/\/people\/teams\/alpha\/leaders\/$/.test(p)) return route.fulfill({ json: [{ uuid: 'l1', leader: 'ld1', leader_name: 'Lê Leader', leader_code: 'LD1' }] })
    if (/\/people\/teams\/[^/]+\/leaders\/$/.test(p)) return route.fulfill({ json: [] })
    const one = p.match(/\/people\/employees\/([^/]+)\/$/)
    if (one) return route.fulfill({ json: everyone.find((item) => item.uuid === one[1]) ?? {} })
    if (p.endsWith('/history/')) return route.fulfill({ json: { employment: [], membership: [] } })
    return route.fulfill({ json: { count: 0, next: null, previous: null, results: [] } })
  })
}

for (const width of [1280, 375]) test(`CEO at ${width}px: two views, chart opens a profile and manages a Team`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 })
  await mock(page, 'ceo')
  await page.goto('/?workspace=people')
  await expect(page.getByRole('heading', { name: 'Nhân sự', exact: true })).toBeVisible()
  await expect(page.getByRole('tab')).toHaveText(['Danh bạ', 'Sơ đồ tổ chức'])
  // Danh bạ is grouped by Team; the status counts filter it on the client.
  const directory = page.getByRole('region', { name: 'Danh bạ' })
  await expect(directory.getByRole('group', { name: 'Team Alpha' })).toContainText('Leader Lê Leader')
  await expect(directory.getByRole('group', { name: 'Team Beta' })).toContainText('Phạm Beta')
  await page.getByRole('group', { name: 'Lọc theo trạng thái' }).getByRole('button', { name: /^Thử việc/ }).click()
  await expect(directory.getByRole('button', { name: /Trần Staff/ })).toBeVisible()
  await expect(directory.getByRole('group', { name: 'Team Beta' })).toHaveCount(0)
  await page.getByRole('group', { name: 'Lọc theo trạng thái' }).getByRole('button', { name: /^Tất cả/ }).click()
  await page.screenshot({ path: `test-results/people-dir-ceo-${width}.png` })
  await expect(page.getByRole('button', { name: 'Thêm Team' })).toBeVisible()
  await page.getByRole('tab', { name: 'Sơ đồ tổ chức' }).click()
  const chart = page.getByRole('region', { name: 'Sơ đồ tổ chức' })
  await expect(chart).toContainText('Nguyễn CEO')
  await expect(chart.getByRole('listitem', { name: 'Team Alpha' })).toContainText('Lê Leader')
  await expect(chart.getByRole('listitem', { name: 'Team Beta' })).toBeVisible()
  await expect(chart.getByRole('article', { name: 'Chưa vào Team' })).toHaveCount(0) // the CEO is the root, not "unassigned"
  await chart.getByRole('button', { name: 'Quản lý Team Alpha' }).click()
  await expect(chart.getByRole('button', { name: 'Gán Leader' })).toBeVisible()
  await expect(chart.getByRole('button', { name: 'Lưu trữ Team' })).toBeDisabled()
  await chart.getByRole('button', { name: /Mở hồ sơ Trần Staff/ }).click()
  await expect(page.getByRole('dialog', { name: 'Hồ sơ nhân sự' }).getByRole('heading', { name: 'Trần Staff' })).toBeVisible()
  await page.screenshot({ path: `test-results/people-profile-ceo-${width}.png` })
  await page.getByRole('button', { name: 'Đóng hồ sơ' }).click()
  await expect(page.getByRole('dialog', { name: 'Hồ sơ nhân sự' })).toHaveCount(0)
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow).toBeLessThanOrEqual(1)
  await page.screenshot({ path: `test-results/people-chart-ceo-${width}.png` })
})

test('Staff sees only their own Team and no Team management', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await mock(page, 'staff')
  await page.goto('/?workspace=people')
  await expect(page.getByRole('tab')).toHaveText(['Danh bạ', 'Sơ đồ tổ chức'])
  await page.getByRole('tab', { name: 'Sơ đồ tổ chức' }).click()
  const chart = page.getByRole('region', { name: 'Sơ đồ tổ chức' })
  await expect(chart.getByRole('article')).toHaveCount(1) // ADR-0142: one market block holding their Team
  await expect(chart.getByRole('listitem', { name: 'Team Alpha' })).toBeVisible()
  await expect(chart.getByRole('button', { name: /Quản lý Team/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Thêm Team' })).toHaveCount(0)
  await chart.getByRole('button', { name: /Mở hồ sơ Lê Leader/ }).click()
  await expect(page.getByRole('dialog', { name: 'Hồ sơ nhân sự' })).toBeVisible()
})
