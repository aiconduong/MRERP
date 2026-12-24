import { test, expect, type Page } from '@playwright/test'

// Product report stale-while-refresh (b704806) on the exact release bundle.
const team = '00000000-0000-0000-0000-000000000001'
const product = '00000000-0000-0000-0000-000000000002'
function body(cost: string, stale = false) {
  const metrics = { count: 1, value: '300000', ad_cost: cost, ratio_applicable: false }
  const row = { key: `${team}/${product}`, employee_uuid: product, team_uuid: team, name: 'QA PRODUCT', employee_code: '', ...metrics }
  return { source: 'facebook_sheet', metrics, team_metrics: metrics, groups: { employee_uuid: [row], employee_date: [{ ...row, date: '2026-11-01' }], date: [{ key: '2026-11-01', ...metrics }] }, ads: [], selected_employee: '', team_uuid: team, ...(stale ? { stale_report: true } : {}) }
}
async function mock(page: Page, product: (fresh: boolean, teamId: string) => Promise<object> | object) {
  // Count only reads that completed: React StrictMode (dev server) mounts twice and
  // aborts the first fetch, which the release bundle never sends.
  const reads: { fresh: boolean; team: string }[] = []
  page.on('requestfinished', req => {
    const url = new URL(req.url())
    if (url.pathname.endsWith('/reports/products/')) reads.push({ fresh: req.headers()['x-report-fresh'] === '1', team: url.searchParams.get('team') || '' })
  })
  await page.route('**/api/**', async route => {
    const req = route.request(), url = new URL(req.url()), path = url.pathname
    if (req.method() !== 'GET') return route.fulfill({ status: 403, json: {} })
    if (path.endsWith('/auth/session/')) return route.fulfill({ json: { authenticated: true, username: 'qa', display_name: 'QA', capabilities: [] } })
    if (path.endsWith('/crm/context/')) return route.fulfill({ json: { role: 'ceo', team_read_access: true, teams: [{ uuid: team, code: 'QA', name: 'QA' }, { uuid: 'team-b', code: 'QB', name: 'QB' }], employees: [], history_window: { min: null, max: null, current_month: '2026-11', unrestricted: true } } })
    if (path.endsWith('/reports/products/')) {
      const fresh = req.headers()['x-report-fresh'] === '1', teamId = url.searchParams.get('team') || ''
      const out: any = await product(fresh, teamId)
      return out.__status ? route.fulfill({ status: out.__status, json: { detail: 'QA unavailable' } }) : route.fulfill({ json: out })
    }
    if (path.endsWith('/freshness/')) return route.fulfill({ json: { version: 'qa', published_at: null } })
    if (path.endsWith('/webcake-version/')) return route.fulfill({ json: { version: 'qa' } })
    return route.fulfill({ json: { count: 0, results: [], version: '1', sales: {}, enabled: false } })
  })
  return reads
}
const total = (page: Page) => page.locator('.ads-ledger tbody tr').first().locator('.ads-period-total')

test('stale table shows at once, then the fresh build replaces it', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message))
  let release!: () => void; const gate = new Promise<void>(r => { release = r })
  const reads = await mock(page, async fresh => { if (!fresh) return body('100000', true); await gate; return body('125000') })
  await page.goto(`/crm/reports?tab=products&team=${team}&from=2026-11-01&to=2026-11-30`)
  await expect(total(page)).toHaveText('100.000')
  release()
  await expect(total(page)).toHaveText('125.000')
  expect(reads).toEqual([{ fresh: false, team }, { fresh: true, team }])
  expect(errors).toEqual([])
})

test('a fresh response is never re-requested and never sends the header', async ({ page }) => {
  const reads = await mock(page, () => body('100000'))
  await page.goto(`/crm/reports?tab=products&team=${team}&from=2026-11-01&to=2026-11-30`)
  await expect(total(page)).toHaveText('100.000')
  await page.waitForTimeout(500)
  expect(reads).toEqual([{ fresh: false, team }])
})

test('failed fresh build keeps the shown table and reports the error', async ({ page }) => {
  const reads = await mock(page, fresh => fresh ? { __status: 503 } : body('100000', true))
  await page.goto(`/crm/reports?tab=products&team=${team}&from=2026-11-01&to=2026-11-30`)
  await expect(total(page)).toHaveText('100.000')
  await expect.poll(() => reads.filter(r => r.fresh).length).toBe(1)
  await expect(page.getByText('QA unavailable')).toBeVisible()
  await expect(total(page)).toHaveText('100.000')
})

test('returning to a scope shows the remembered table before the network answers', async ({ page }) => {
  let slow = false
  const reads = await mock(page, async (_fresh, teamId) => { if (slow && teamId === team) await new Promise(r => setTimeout(r, 3000)); return body(teamId === team ? '100000' : '200000') })
  await page.goto(`/crm/reports?tab=products&team=${team}&from=2026-11-01&to=2026-11-30`)
  await expect(total(page)).toHaveText('100.000')
  await page.getByRole('combobox', { name: 'Team', exact: true }).click()
  await page.getByRole('option', { name: 'QB', exact: true }).click()
  await expect(total(page)).toHaveText('200.000')
  slow = true
  await page.getByRole('combobox', { name: 'Team', exact: true }).click()
  await page.getByRole('option', { name: 'QA', exact: true }).click()
  await expect(total(page)).toHaveText('100.000', { timeout: 1500 })
  expect(reads.every(r => !r.fresh)).toBe(true)
})
