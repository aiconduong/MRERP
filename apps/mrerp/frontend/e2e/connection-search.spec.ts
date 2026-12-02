import { test, expect, type Page } from '@playwright/test'

// ADR-0116 (user 28/11/2026): one search box on Cấu hình kết nối, for the Team on screen only.
const accounts = [81, 85].map(n => ({ account_id: n === 85 ? 'act_1065212755871475' : 'act_2602971466808357', name: `MR - EDU ${n}`, currency: 'USD', access: 'readable', account_status: 'Hoạt động',
  business: null, last_fetched_at: '2026-11-28T08:03:00Z', error_code: '', error: '', cpqc: 'counting', shared_with: [] }))
const pages = [{ page_id: 'p1', team_uuid: 'edu', employee_uuid: null, employee_name: 'Chưa phân bổ', name: 'Sketchup USB', location: 'usb.mrecom.store/sketchup', state: 'active', pending: 0,
  last_received_at: '2026-11-28T08:00:00Z', last_order_at: '2026-11-28T08:00:00Z', last_api: null, observed_apis: [], source: 'webcake', order_people: [] },
  { page_id: 'p2', team_uuid: 'edu', employee_uuid: null, employee_name: 'Chưa phân bổ', name: 'Sách nấu ăn', location: 'nauan.ladi.site/50-mon', state: 'active', pending: 0,
  last_received_at: null, last_order_at: null, last_api: null, observed_apis: [], source: 'webcake', order_people: [] }]

async function open(page: Page, width = 1440) {
  const queries: string[] = []
  await page.setViewportSize({ width, height: 900 })
  await page.route('**/api/**', route => {
    const u = new URL(route.request().url()), p = u.pathname
    if (p.endsWith('/auth/session/')) return route.fulfill({ json: { authenticated: true, auth_method: 'native', employee_uuid: 'qa', display_name: 'QA', capabilities: [] } })
    if (p.endsWith('/crm/context/')) return route.fulfill({ json: { role: 'leader', employee_uuid: 'qa', team_uuid: 'edu', teams: [{ uuid: 'edu', name: 'EDU', code: 'EDU' }], write_teams: [{ uuid: 'edu' }], employees: [], history_window: { min: null, max: null, current_month: '2026-11', unrestricted: true } } })
    if (p.endsWith('/connections/search/')) {
      const q = u.searchParams.get('q') || ''; queries.push(`${u.searchParams.get('team')}:${q}`)
      const all = [
        { group: 'account', tab: 'cpqc', source: 'facebook', key: 'act_1065212755871475', title: 'MR - EDU 85', detail: 'act_1065212755871475 · USD · Asia/Shanghai' },
        { group: 'page', tab: 'sales', source: 'webcake', key: 'usb.mrecom.store/sketchup', title: 'Sketchup USB', detail: 'usb.mrecom.store/sketchup · Lê Xuân Hữu' },
        { group: 'person', tab: 'sales', source: 'webcake', key: 'usb.mrecom.store/sketchup', title: 'HUULX · Lê Xuân Hữu', detail: 'Mã Ads HUU · 1 page: Sketchup USB' }]
      const hit = (x: typeof all[number]) => (x.title + x.detail).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').includes(q.toLowerCase())
      return route.fulfill({ json: { results: all.filter(hit) } })
    }
    if (p.endsWith('/webcake/manage/pages/')) {
      const s = (u.searchParams.get('search') || '').toLowerCase()
      const rows = pages.filter(r => !s || r.name.toLowerCase().includes(s) || r.location.includes(s))
      return route.fulfill({ json: { count: rows.length, results: rows } })
    }
    if (p.endsWith('/webcake/manage/')) return route.fulfill({ json: { teams: [{ uuid: 'edu', name: 'EDU', code: 'EDU', pages: 2, unassigned: 0, attention: 0, last_order_at: null, can_configure: true, page_search: '' }], people: [], configurations: [], api_filters: [], unverified_pages: 0 } })
    if (p.endsWith('/campaigns/source/')) return route.fulfill({ json: u.searchParams.get('team')
      ? { team: 'edu', can_refresh: true, source: { fingerprint: 'a1b2c3d4', checked_at: null, configured: true, kind: 'own', permissions: ['ads_read'] }, accounts }
      : { teams: [{ team: 'edu', configured: true, identity: null, accounts: 2, missing_permission: 0 }] } })
    if (p.endsWith('/facebook/configuration/')) return route.fulfill({ json: { can_configure: true, can_create: true, source: 'own', shared_teams: 1, previous: null, can_restore: false } })
    return route.fulfill({ json: { count: 0, results: [], version: '1' } })
  })
  await page.goto('/crm/webcake?team=edu')
  await expect(page.getByRole('combobox', { name: 'Tìm trong Team' })).toBeVisible()
  return queries
}

test('an ad account result opens CPQC · Facebook and highlights its row', async ({ page }) => {
  const queries = await open(page)
  const box = page.getByRole('combobox', { name: 'Tìm trong Team' })
  await box.click()
  await box.fill('EDU 85')
  const list = page.getByRole('listbox', { name: 'Kết quả tìm' })
  await expect(list).toContainText('Tài khoản quảng cáo · 1')
  await expect(list).toContainText('CPQC · Facebook')
  await page.screenshot({ path: '../../../output/mockups/tim-kiem-that-1440.png' })
  await box.press('Enter')
  await expect(page.getByRole('button', { name: 'CPQC' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('tr.cs-hit')).toContainText('MR - EDU 85')
  expect(queries.every(q => q.startsWith('edu:'))).toBeTruthy()  // the open Team only
})

test('a page result opens Doanh số · Webcake narrowed to that page; accents do not matter', async ({ page }) => {
  await open(page)
  await page.getByRole('combobox', { name: 'Tìm trong Team' }).click()
  await page.getByRole('combobox', { name: 'Tìm trong Team' }).fill('huu')
  const list = page.getByRole('listbox', { name: 'Kết quả tìm' })
  await expect(list).toContainText('Nhân sự · 1')
  await list.getByRole('option', { name: /Sketchup USB/ }).first().click()
  await expect(page.locator('tr.cs-hit')).toContainText('Sketchup USB')
  await expect(page.getByText('Sách nấu ăn')).toHaveCount(0)
})

test('nothing found and phone width', async ({ page }) => {
  await open(page, 375)
  await page.getByRole('combobox', { name: 'Tìm trong Team' }).click()
  await page.getByRole('combobox', { name: 'Tìm trong Team' }).fill('zzz')
  await expect(page.getByRole('listbox', { name: 'Kết quả tìm' })).toContainText('Không thấy "zzz" trong Team này.')
  await page.getByRole('combobox', { name: 'Tìm trong Team' }).fill('EDU')
  await expect(page.getByRole('listbox', { name: 'Kết quả tìm' })).toContainText('MR - EDU 85')
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1)
  await page.screenshot({ path: '../../../output/mockups/tim-kiem-that-375.png' })
})

test('a saved login autofilled into the box is ignored (prod 28/11)', async ({ page }) => {
  const queries = await open(page)
  const box = page.getByRole('combobox', { name: 'Tìm trong Team' })
  await expect(box).toHaveAttribute('readonly', '')  // browsers never autofill a read-only field
  // What a password manager does: set the value and fire input without the user focusing the box.
  await box.evaluate((el: HTMLInputElement) => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    set.call(el, 'MREO01'); el.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await page.waitForTimeout(400)
  await expect(box).toHaveValue('')
  expect(queries).toEqual([])
  await box.click()
  await expect(box).not.toHaveAttribute('readonly', '')
  await box.fill('EDU 85')
  await expect(page.getByRole('listbox', { name: 'Kết quả tìm' })).toContainText('MR - EDU 85')
})
