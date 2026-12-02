import { test, expect, type Page } from '@playwright/test'

// ADR-0122 (user 02/12/2026, mockup "tab-nhan-su-them-tay"): Malaysia has no ERP Ads staff, so no automatic tab. A
// Leader adds a tab for an Ads code of the Team's orders (Enter adds, the list stays open), removes it with ×; Ads
// staff only see the tabs.
const T = '00000000-0000-0000-0000-0000000000aa'
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`
const people = [
  { uuid: id(1), code: 'MRE012', erp_code: 'MRE012', tab_label: 'Thao', name: 'Phạm Văn Thao', team_uuid: T, job_title: '', rank: 'leader' },
  { uuid: id(2), code: 'MRE060', erp_code: 'MRE060', tab_label: 'Anh', name: 'Ngô Việt Anh', team_uuid: T, job_title: 'Test', rank: 'staff' },
]
const stand = (code: string) => `5a000000-0000-5000-8000-${code.padEnd(12, '0').slice(0, 12).replace(/[^0-9a-f]/gi, '0')}`
const tab = (code: string) => ({ tab_uuid: `tab-${code}`, kind: 'code', value: code, team_uuid: T, uuid: stand(code), tab_label: code, name: code, code })
const codes = [
  { code: 'ML6', orders: 38, last_order_at: '2026-12-01T11:35:40Z', money: [{ currency: 'MYR', amount: '184300' }], owner_name: '', has_tab: false, product_like: false },
  { code: 'DAT', orders: 32, last_order_at: '2026-12-01T10:05:52Z', money: [{ currency: 'MYR', amount: '153800' }], owner_name: '', has_tab: false, product_like: false },
  { code: 'UMPANREPTILIA', orders: 47, last_order_at: '2026-12-01T12:29:00Z', money: [{ currency: 'MYR', amount: '188000' }], owner_name: '', has_tab: false, product_like: true },
]

async function open(page: Page, role = 'leader', saved: ReturnType<typeof tab>[] = []) {
  const calls: string[] = []
  let tabs = [...saved]
  await page.route('**/api/**', async route => {
    const req = route.request(), path = new URL(req.url()).pathname
    if (path.endsWith('/auth/session/')) return route.fulfill({ json: { authenticated: true, username: 'qa', capabilities: [], product_entitlements: [] } })
    if (path.endsWith('/crm/context/')) return route.fulfill({ json: { role, employee_uuid: id(1), team_uuid: T, team_read_access: true,
      teams: [{ uuid: T, code: 'MY', name: 'Malaysia' }], employees: people, performance_employees: people, report_employees: people, report_tabs: tabs } })
    if (path.includes('/report-tabs/')) {
      calls.push(`${req.method()} ${path.replace('/api/v1/crm', '')} ${req.postData() ?? ''}`.trim())
      if (req.method() === 'POST') {
        const body = req.postDataJSON(); const added = tab(String(body.value).toUpperCase()); tabs = [...tabs, added]
        return route.fulfill({ status: 201, json: { tabs, candidates: { codes: codes.map(c => ({ ...c, has_tab: tabs.some(t => t.value === c.code) })), people: [] }, can_edit: true, added: added.tab_uuid } })
      }
      if (req.method() === 'DELETE') { tabs = tabs.filter(t => !path.includes(t.tab_uuid)); return route.fulfill({ json: { tabs, candidates: null, can_edit: true } }) }
      return route.fulfill({ json: { tabs, candidates: { codes: codes.map(c => ({ ...c, has_tab: tabs.some(t => t.value === c.code) })),
        people: people.map(p => ({ uuid: p.uuid, name: p.name, code: p.code, job_title: p.job_title, rank: p.rank, has_tab: false })) }, can_edit: true } })
    }
    if (path.endsWith('/freshness/') || path.includes('version')) return route.fulfill({ json: { version: '1' } })
    if (path.endsWith('/reports/products/') || path.endsWith('/reports/')) return route.fulfill({ json: { source: 'facebook_sheet', metrics: { count: 0, value: '0', ad_cost: '0' },
      groups: { employee_uuid: [], employee_date: [], date: [] }, ads: [], team_metrics: { count: 0, value: '0', ad_cost: '0' }, team_uuid: T } })
    if (path.includes('/google/ads-codes/')) return route.fulfill({ json: { codes: [], suggested: [], people: [], fixes: [] } })
    return route.fulfill({ json: {} })
  })
  await page.goto(`/crm/reports?tab=products&team=${T}&from=2026-11-26&to=2026-12-01`)
  await expect(page.getByRole('link', { name: 'Tổng hợp MKT', exact: true })).toBeVisible()
  return calls
}

for (const width of [1440, 375]) test(`at ${width}px a Leader adds code tabs with Enter and removes one`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 })
  const calls = await open(page)
  await expect(page.locator('.report-ads-tab')).toHaveCount(0)  // no ERP Ads staff: no automatic tab
  await page.getByRole('button', { name: 'Thêm tab' }).click()
  const picker = page.getByRole('dialog', { name: 'Thêm tab xem từng người' })
  await expect(picker).toContainText('Mã Ads có đơn')
  await expect(picker).toContainText('38 đơn')
  await expect(picker).toContainText('Không giống mã người')       // UMPANREPTILIA is a product name
  await expect(picker).toContainText('Nhân sự ERP của Team')
  await picker.getByLabel('Tìm mã Ads hoặc tên nhân sự').fill('dat')
  await picker.getByLabel('Tìm mã Ads hoặc tên nhân sự').press('Enter')
  await expect(page.locator('.report-ads-tab[aria-current=page]')).toHaveText('DAT')  // opened at once (02/12: listed in the "Nhân sự" menu)
  await expect(page).toHaveURL(new RegExp(`employee=${stand('DAT')}`))
  await expect(picker).toBeVisible()                                // stays open for the next one
  await picker.getByRole('option', { name: /ML6/ }).click()
  await expect(page.locator('.report-ads-tab')).toHaveText(['DAT', 'ML6'])
  expect(calls.filter(c => c.startsWith('POST'))).toEqual([
    `POST /report-tabs/ {"team":"${T}","kind":"code","value":"DAT"}`, `POST /report-tabs/ {"team":"${T}","kind":"code","value":"ML6"}`])
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow).toBeLessThanOrEqual(1)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('note')).toContainText('mã chưa gắn hồ sơ ERP')
  await page.locator('.report-person-menu').evaluate((d: HTMLDetailsElement) => { d.open = true })
  await page.getByRole('button', { name: 'Bỏ tab DAT' }).click()
  await expect(page.locator('.report-ads-tab')).toHaveText(['ML6'])
})

test('Ads staff see the tabs a Leader added but no Thêm tab and no ×', async ({ page }) => {
  await open(page, 'ads', [tab('DAT')])
  await expect(page.locator('.report-ads-tab')).toHaveText(['DAT'])
  await expect(page.getByRole('button', { name: 'Thêm tab' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /Bỏ tab/ })).toHaveCount(0)
})
