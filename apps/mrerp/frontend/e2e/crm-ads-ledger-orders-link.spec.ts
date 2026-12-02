import { test, expect } from '@playwright/test'

// Prod 01/12/2026: a count on a row with no ERP person (CPQC "Chưa phân bổ", "Nhân sự mới · mã") opened the order list
// with employee=__unassigned__ and the list said "Bộ lọc Team/nhân sự không hợp lệ". It now opens "unassigned".
const P = '11111111-1111-4111-8111-111111111111', T = 't1'
const row = (key: string, extra = {}) => ({ key, team_uuid: T, value: '300000', ad_cost: '60000', count: 3, ...extra })
const report = {
  source: 'facebook_sheet', metrics: row('all'), definitions: 'QA',
  groups: {
    employee_uuid: [row(`${T}/${P}`, { employee_uuid: P, name: 'Nguyễn Minh Anh', employee_code: 'QA0' }),
      row(`${T}/__unassigned__`, { employee_uuid: null, name: 'Chưa phân bổ', employee_code: '' })],
    employee_date: [], date: [], team_uuid: [],
  },
}

test('order links: a person opens that person, a row with no ERP person opens "unassigned"', async ({ page, context }) => {
  await context.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/auth/session/')) return route.fulfill({ json: { authenticated: true, username: 'qa', capabilities: [], product_entitlements: [] } })
    if (path.endsWith('/crm/context/')) return route.fulfill({ json: { role: 'ceo', employee_uuid: P, default_team_uuid: T, team_uuid: T, teams: [{ uuid: T, code: 'T1', name: 'Trend' }],
      employees: [{ uuid: P, name: 'Nguyễn Minh Anh', code: 'QA0', team_uuid: T, job_title: 'Ads', rank: 'staff' }] } })
    if (path.endsWith('/crm/reports/')) return route.fulfill({ json: report })
    return route.fulfill({ json: {} })
  })
  await page.goto(`/crm/reports?tab=sales&team=${T}&from=2026-11-01&to=2026-11-03`)
  const link = (name: string) => page.getByRole('link', { name: `Xem đơn ${name} · Tổng kỳ` }).first()
  await expect(link('Nguyễn Minh Anh')).toBeVisible()
  expect(new URL(await link('Nguyễn Minh Anh').getAttribute('href') ?? '', 'http://x').searchParams.get('employee')).toBe(P)
  expect(new URL(await link('Chưa phân bổ').getAttribute('href') ?? '', 'http://x').searchParams.get('employee')).toBe('unassigned')
})
