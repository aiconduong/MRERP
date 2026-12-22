import { test, expect, type Page } from '@playwright/test'

// ADR-0118 (user 28/11/2026): "như sheet là leader sửa luôn tên, sau đó nhận diện luôn". The code of a "Nhân sự mới"
// row has a pencil: type the right code, Enter, done. The typo it took is only a hover hint (no extra line).
const teams = [{ uuid: 'trend', code: 'TREND_ADS', name: 'Trend Ads', units: ['FB', 'GG'], market: 'PH' }]
const employees = [{ uuid: 'gg1', name: 'Ads GG', code: 'GG1', team_uuid: 'trend', job_title: 'Ads Google', rank: 'staff' }]
const row = (code: string, fixed: string[] = []) => ({ key: `trend/__unassigned__:${code}`, team_uuid: 'trend', employee_uuid: null, name: `Nhân sự mới · ${code}`,
  employee_code: '', new_code: code, new_since: '2026-11-24', fixed_from: fixed, ad_cost: '53830', value: null, count: null })

async function mock(page: Page, role: string, rows: ReturnType<typeof row>[]) {
  const writes: { method: string; path: string; body: string }[] = []
  await page.route('**/api/v1/auth/session/', route => route.fulfill({ json: { authenticated: true, auth_method: 'native', employee_uuid: 'lead', display_name: 'QA', capabilities: [] } }))
  await page.route('**/api/v1/crm/**', route => {
    const u = new URL(route.request().url())
    if (u.pathname.endsWith('/context/')) return route.fulfill({ json: { role, employee_uuid: 'lead', team_uuid: 'trend', team_read_access: true, teams, employees, performance_employees: employees } })
    if (u.pathname.includes('/reports/') && !u.pathname.includes('/reports/sales')) return route.fulfill({ json: { source: 'facebook_sheet', cost_source: 'google',
      groups: { employee_uuid: rows, employee_date: rows.map(r => ({ ...r, date: '2026-11-24' })), date: [] }, metrics: { count: 0, value: '0', ad_cost: '53830' }, accounts: [] } })
    if (u.pathname.includes('/google/ads-codes/')) {
      if (route.request().method() !== 'GET') { writes.push({ method: route.request().method(), path: u.pathname, body: route.request().postData() || '' }); return route.fulfill({ status: route.request().method() === 'POST' ? 201 : 200, json: { fixes: [] } }) }
      return route.fulfill({ json: { codes: [], suggested: [], people: [{ uuid: 'gg1', name: 'Ads GG', code: 'GG1' }], fixes: [{ uuid: 'fix-1', wrong: 'THANHTT', right: 'THANHNN' }] } })
    }
    return route.fulfill({ json: { count: 0, results: [], version: '1' } })
  })
  return writes
}
const open = (page: Page) => page.goto('/crm/reports?tab=sales&team=trend%3AGG&from=2026-11-01&to=2026-11-30')

test('Leader fixes a typo in place: pencil, type the right code, Enter', async ({ page }) => {
  const writes = await mock(page, 'leader', [row('THANHTT')])
  await open(page)
  const cell = page.locator('th.ads-new-person')
  await cell.getByRole('button', { name: 'Sửa mã THANHTT' }).click()
  const input = cell.getByRole('textbox', { name: 'Sửa mã THANHTT' })
  await expect(input).toBeFocused()
  await input.fill('THANH TT'); await input.press('Enter')
  await expect(cell.getByRole('alert')).toContainText('Mã chỉ gồm chữ in hoa')
  expect(writes).toHaveLength(0)  // a bad code is never sent
  await input.fill('thanhnn'); await input.press('Enter')
  await expect.poll(() => writes[0]).toEqual({ method: 'POST', path: '/api/v1/crm/google/ads-codes/fixes/', body: JSON.stringify({ team: 'trend', wrong: 'THANHTT', right: 'THANHNN' }) })
})

test('The right code row stays one clean line; the typo it took is only a hover hint', async ({ page }) => {
  // User 28/11/2026: "Gồm mã THANHTT (gõ nhầm) · Hoàn tác" under the code was "rất thừa thãi".
  await mock(page, 'ceo', [row('THANHNN', ['THANHTT'])])
  await open(page)
  const cell = page.locator('th.ads-new-person')
  await expect(cell).toContainText('THANHNN')
  await expect(cell).not.toContainText('gõ nhầm')
  await expect(cell.getByRole('button', { name: 'Hoàn tác' })).toHaveCount(0)
  await expect(cell.locator('.ads-person-name')).toHaveAttribute('title', 'Gồm cả mã THANHTT')
})

test('Ads staff see the code but cannot edit it', async ({ page }) => {
  await mock(page, 'ads', [row('THANHNN', ['THANHTT'])])
  await open(page)
  const cell = page.locator('th.ads-new-person')
  await expect(cell).toContainText('THANHNN')
  await expect(cell.getByRole('button', { name: /Sửa mã/ })).toHaveCount(0)
})
