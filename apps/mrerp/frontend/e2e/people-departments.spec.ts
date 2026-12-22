import { expect, test, type Page } from '@playwright/test'

// Prototype Phòng ban: a display-only grouping of Teams. The chart stays flat until "Nhóm theo phòng ban" is switched
// on; Danh bạ gets a department filter; only HR/CEO see the "Phòng ban" button. The server is mocked here.
const person = (uuid: string, name: string, team: string | null, extra: Record<string, unknown> = {}) => ({
  uuid, employee_code: uuid.toUpperCase(), display_name: name, team, team_name: team === 'alpha' ? 'Alpha' : team === 'beta' ? 'Beta' : '',
  rank: 'staff', job_title: 'Ads Facebook', employment_status: 'official', employment_status_label: 'Chính thức', ...extra,
})
const teams = [{ uuid: 'alpha', code: 'ALPHA', name: 'Alpha' }, { uuid: 'beta', code: 'BETA', name: 'Beta' }]
const everyone = [person('ceo1', 'Nguyễn CEO', null, { rank: 'ceo' }), person('st1', 'Trần Alpha', 'alpha'), person('st2', 'Phạm Beta', 'beta')]
const departments = [{ uuid: 'kd', code: 'KD', name: 'Phòng Kinh doanh', color: 'blue', head_uuid: 'st1', head_name: 'Trần Alpha', is_active: true, team_uuids: ['alpha'] }]

async function mock(page: Page, caps: string[]) {
  await page.context().route('**/api/**', (route) => {
    const p = new URL(route.request().url()).pathname
    if (p.endsWith('/auth/session/')) return route.fulfill({ json: { authenticated: true, username: 'qa', employee_uuid: 'ceo1', display_name: 'QA', capabilities: caps, product_entitlements: ['mrerp'] } })
    if (p === '/api/v1/people/employees/') return route.fulfill({ json: { count: everyone.length, next: null, previous: null, results: everyone, status_counts: { all: 3, official: 3, probation: 0 } } })
    if (p === '/api/v1/people/teams/') return route.fulfill({ json: { count: 2, next: null, previous: null, results: teams } })
    if (p === '/api/v1/people/departments/') return route.fulfill({ json: departments })
    if (/\/leaders\/$/.test(p)) return route.fulfill({ json: [] })
    return route.fulfill({ json: { count: 0, next: null, previous: null, results: [] } })
  })
}

for (const width of [1280, 375]) test(`HR at ${width}px: department filter, grouping toggle and manager`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 })
  await mock(page, ['people_domain.manage_departments', 'people_domain.view_hr_detail', 'people_domain.manage_organization', 'people_domain.manage_membership'])
  await page.goto('/?workspace=people')
  await expect(page.getByRole('tab')).toHaveText(['Danh bạ', 'Sơ đồ tổ chức'])
  const directory = page.getByRole('region', { name: 'Danh bạ' })
  await page.getByLabel('Lọc theo phòng ban').selectOption('kd')
  await expect(directory.getByRole('group', { name: 'Team Alpha' })).toBeVisible()
  await expect(directory.getByRole('group', { name: 'Team Beta' })).toHaveCount(0)
  await page.getByLabel('Lọc theo phòng ban').selectOption('none')
  await expect(directory.getByRole('group', { name: 'Team Beta' })).toBeVisible()
  await page.getByLabel('Lọc theo phòng ban').selectOption('')

  await page.getByRole('tab', { name: 'Sơ đồ tổ chức' }).click()
  const chart = page.getByRole('region', { name: 'Sơ đồ tổ chức' })
  await expect(chart.getByRole('region', { name: 'Phòng ban Phòng Kinh doanh' })).toHaveCount(0) // off by default
  await page.getByRole('switch', { name: 'Nhóm theo phòng ban' }).check()
  await expect(chart.getByRole('region', { name: 'Phòng ban Phòng Kinh doanh' }).getByRole('article', { name: 'Team Alpha' })).toBeVisible()
  await expect(chart.getByRole('region', { name: 'Chưa có phòng ban' }).getByRole('article', { name: 'Team Beta' })).toBeVisible()

  await page.getByRole('button', { name: 'Phòng ban', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Quản lý phòng ban' })).toContainText('Trưởng phòng: Trần Alpha')
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow).toBeLessThanOrEqual(1)
})

test('Staff sees no department controls', async ({ page }) => {
  await mock(page, [])
  await page.goto('/?workspace=people')
  await expect(page.getByRole('tab')).toHaveText(['Danh bạ', 'Sơ đồ tổ chức'])
  await expect(page.getByLabel('Lọc theo phòng ban')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Phòng ban', exact: true })).toHaveCount(0)
})
