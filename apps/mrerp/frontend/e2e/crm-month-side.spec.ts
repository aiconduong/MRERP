import { test, expect, type BrowserContext } from '@playwright/test'
const people = [{ uuid: 'p0', name: 'LINHTX · EDU', code: 'LINHTX', team_uuid: 't1', job_title: 'Ads TikTok', rank: 'staff' }]
const row = (key: string, value: string, cost: string, count = 1) => ({ key, value, ad_cost: cost, count })
const report = {
  metrics: row('all', '500000', '100000', 5),
  groups: { employee_uuid: [row('p0', '500000', '100000', 5)], employee_date: [{ ...row('p0', '500000', '100000', 5), date: '2026-11-01' }],
    date: [row('2026-11-01', '500000', '100000', 5)], team_uuid: [] }, definitions: 'QA only',
}
async function fixture(context: BrowserContext, role: string, fxEdit: boolean, targetEdit: boolean) {
  const puts: { path: string; body: Record<string, unknown> }[] = []
  let fx = { rate: '400.0000', version: 1, can_edit: fxEdit }, target = { target: '7000000000', ads_percent: '29', version: 1, can_edit: targetEdit }
  await context.route('**/api/**', async route => {
    const url = new URL(route.request().url()), method = route.request().method()
    if (url.pathname.endsWith('/auth/session/')) return route.fulfill({ json: { authenticated: true, username: 'qa', capabilities: [], product_entitlements: [] } })
    if (url.pathname.endsWith('/crm/context/')) return route.fulfill({ json: { role, employee_uuid: 'p0', default_team_uuid: 't1', team_uuid: 't1', teams: [{ uuid: 't1', code: 'EDU', name: 'EDU' }], employees: people } })
    if (url.pathname.endsWith('/crm/reports/')) return route.fulfill({ json: report })
    if (url.pathname.endsWith('/reports/sales-fx/')) {
      if (method === 'PUT') { const body = route.request().postDataJSON(); puts.push({ path: 'fx', body }); fx = { rate: String(body.rate), version: 2, can_edit: true } }
      return route.fulfill({ json: fx })
    }
    if (url.pathname.endsWith('/reports/sales-target/')) {
      if (method === 'PUT') { const body = route.request().postDataJSON(); puts.push({ path: 'target', body }); target = { target: String(body.target), ads_percent: String(body.ads_percent), version: 2, can_edit: true } }
      return route.fulfill({ json: target })
    }
    return route.fulfill({ status: 403, json: { detail: 'Outside test fixture' } })
  })
  return puts
}
const url = '/crm/reports?tab=sales&team=t1&from=2026-11-01&to=2026-11-30'
test('Month column shows target, ADS and rate; Leader edits target but not the rate', async ({ page, context }) => {
  const puts = await fixture(context, 'leader', false, true); await page.setViewportSize({ width: 1440, height: 900 }); await page.goto(url)
  const side = page.locator('.ads-aggregate .month-side')
  await expect(page.locator('.ads-ledger thead th').first()).toHaveText('Tháng 11')
  await expect(side.locator('.month-side-target b')).toHaveText('7 TỶ')
  await expect(side.locator('.month-side-ads b')).toHaveText('29%')
  await expect(side.locator('.month-side-fx b')).toHaveText('400')
  await expect(page.getByRole('button', { name: 'Sửa tỷ giá' })).toHaveCount(0)
  // Each person: row number and the platform icon from the ERP position (Ads TikTok).
  const personSide = page.locator('.ads-person-group .ads-side-person').first()
  await expect(personSide.locator('.ads-side-index')).toHaveText('1')
  await expect(personSide.getByRole('img', { name: 'TikTok' })).toBeVisible()
  await expect(personSide.getByRole('img', { name: 'Shopee' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Sửa target và %ADS' }).first().click()
  await page.getByLabel('Target (tỷ đồng)').fill('7,5'); await page.getByRole('textbox', { name: '%ADS' }).fill('28.5')
  await page.getByRole('button', { name: 'Áp dụng' }).click()
  await expect(side.locator('.month-side-target b')).toHaveText('7,5 TỶ')
  await expect(side.locator('.month-side-ads b')).toHaveText('28,5%')
  expect(puts).toEqual([{ path: 'target', body: { team: 't1', month: '2026-11', target: '7500000000', ads_percent: '28.5', version: 1 } }])
  // The side cell stays inside the four aggregate rows and the name column is narrower.
  const cell = await page.locator('.ads-aggregate td.ads-side').boundingBox(), rows = await page.locator('.ads-aggregate tr').evaluateAll(r => r.map(e => e.getBoundingClientRect().height))
  expect(Math.abs(cell!.height - rows.reduce((a, b) => a + b, 0))).toBeLessThan(2)
  expect((await page.locator('.ads-ledger thead .ads-person').boundingBox())!.width).toBeLessThan(130)
})
test('Server-allowed accountant applies the month rate', async ({ page, context }) => {
  const puts = await fixture(context, 'accountant', true, false); await page.goto(url)
  await expect(page.getByRole('button', { name: 'Sửa target và %ADS' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Sửa tỷ giá' }).click()
  await expect(page.getByText('Áp dụng cho toàn bộ tháng 11/2026')).toBeVisible()
  await page.getByLabel('PHP → VND').fill('405'); await page.getByRole('button', { name: 'Áp dụng' }).click()
  await expect(page.locator('.ads-aggregate .month-side-fx b')).toHaveText('405')
  expect(puts).toEqual([{ path: 'fx', body: { team: 't1', month: '2026-11', rate: '405', version: 1 } }])
})

test('Split Team: the GG unit has its own PhP/VND box, which also rates its Google cost', async ({ page, context }) => {
  // User 20/11/2026: Trend GG and Trend FB each keep their own box; saving it applies from now on.
  const gets: string[] = [], puts: Record<string, unknown>[] = []
  let fx = { rate: '398.0000', version: 0, can_edit: true }
  await context.route('**/api/**', async route => {
    const url = new URL(route.request().url()), method = route.request().method()
    if (url.pathname.endsWith('/auth/session/')) return route.fulfill({ json: { authenticated: true, username: 'qa', capabilities: [], product_entitlements: [] } })
    if (url.pathname.endsWith('/crm/context/')) return route.fulfill({ json: { role: 'ceo', mkt_sales_gross: true, employee_uuid: 'p0', default_team_uuid: 't1', team_uuid: 't1',
      teams: [{ uuid: 't1', code: 'TREND_ADS', name: 'Trend Ads', units: ['FB', 'GG'] }], employees: people } })
    if (url.pathname.endsWith('/crm/reports/')) return route.fulfill({ json: report })
    if (url.pathname.endsWith('/reports/sales-fx/')) {
      if (method === 'PUT') { const body = route.request().postDataJSON(); puts.push(body); fx = { rate: String(body.rate), version: 1, can_edit: true } }
      else gets.push(url.search)
      return route.fulfill({ json: fx })
    }
    if (url.pathname.endsWith('/reports/sales-target/')) return route.fulfill({ json: { target: null, ads_percent: null, version: 0, can_edit: false } })
    return route.fulfill({ status: 403, json: { detail: 'Outside test fixture' } })
  })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/crm/reports?tab=sales&team=t1%3AGG&from=2026-11-01&to=2026-11-30')
  await expect(page.locator('.ads-aggregate .month-side-fx b')).toHaveText('398')
  expect(gets.some(q => q.includes('unit=GG'))).toBe(true)
  await page.getByRole('button', { name: 'Sửa tỷ giá' }).click()
  await expect(page.getByText('Chỉ khối GG: doanh số và chi phí Google nhân theo tỷ giá này.')).toBeVisible()
  await page.getByLabel('PHP → VND').fill('400'); await page.getByRole('button', { name: 'Áp dụng' }).click()
  await expect(page.locator('.ads-aggregate .month-side-fx b')).toHaveText('400')
  expect(puts).toEqual([{ team: 't1', month: '2026-11', rate: '400', version: 0, unit: 'GG' }])
})
