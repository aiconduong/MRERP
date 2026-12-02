import { test, expect, type Page } from '@playwright/test'

// ADR-0109 (user 26/11): LadiPage is a source in "Doanh số" next to Webcake, for every Team. Numbers below come
// from the LadiPage simulation (crm_domain/sim_ladipage.py): orders and sales per page, per person.
const teams = [
  { uuid: 'my', name: 'Malaysia', code: 'MALAYSIA', pages: 0, ladipage_pages: 4, unassigned: 0, attention: 0, last_order_at: '2026-11-26T03:08:00Z', can_configure: true, page_search: '' },
  { uuid: 'edu', name: 'EDU', code: 'EDU', pages: 202, ladipage_pages: 0, unassigned: 136, attention: 0, last_order_at: '2026-11-26T03:00:00Z', can_configure: true, page_search: '' },
]
const ladipage = {
  date: '2026-11-26', orders: 8, sales: '3045496', last_order_at: '2026-11-26T03:08:00Z', pos: { shops: 2, errors: 1 },
  pages: [
    { page_id: 'p1', host: 'denngu.mrecom.store', path: '/den-ngu-tre-em', last_order_at: '2026-11-26T03:03:00Z', state: 'active', orders: 3, sales: '914206', pending: 1, shop: 'Shop PH',
      people: [{ employee_uuid: 'e1', code: 'LINHTX', name: 'Linh', orders: 2, sales: '675804' }, { employee_uuid: 'e2', code: 'DUONG', name: 'Dương', orders: 1, sales: '238402' }] },
    { page_id: 'p2', host: 'sofa-xinh.ladi.site', path: '/sofa-mini', last_order_at: '2026-11-26T03:06:00Z', state: 'active', orders: 3, sales: '1383846', pending: 0,
      people: [{ employee_uuid: 'e3', code: 'TULT', name: 'Tú', orders: 2, sales: '715604' }, { employee_uuid: 'e2', code: 'DUONG', name: 'Dương', orders: 1, sales: '668242' }] },
    { page_id: 'p3', host: 'sach.mrecom.store', path: '/combo-sach', last_order_at: '2026-11-26T03:08:00Z', state: 'active', orders: 2, sales: '747444', pending: 0,
      people: [{ employee_uuid: 'e1', code: 'LINHTX', name: 'Linh', orders: 1, sales: '517002' }, { employee_uuid: 'e3', code: 'TULT', name: 'Tú', orders: 1, sales: '230442' }] },
    { page_id: 'p4', host: 'qua-tang.ladi.site', path: '/hop-qua', last_order_at: '2026-11-23T08:00:00Z', state: 'quiet', orders: 0, sales: null, pending: 0, people: [] },
    // User 28/11: a page seen in POS shows at once, with how CRM read its newest POS order (an old one: never counted).
    { page_id: 'p5', host: 'www.yamanbooks.com', path: '/green_kitchen', last_order_at: '2026-08-30T02:00:00Z', state: 'quiet', orders: 0, sales: null, pending: 0, shop: 'Shop PH', people: [],
      pos: { ads: 'LINHTX', amount: '1299', currency: 'PHP', product: 'GREEN KITCHEN FOR HEALING', time: '2026-08-30T02:00:00Z', old: true, known: true, ad_ref: true } },
    { page_id: 'p6', host: 'www.muntingaklatan.click', path: '/1-autocad', last_order_at: '2026-07-24T02:00:00Z', state: 'quiet', orders: 0, sales: null, pending: 0, shop: 'Shop PH', people: [],
      pos: { ads: '', amount: '899', currency: 'PHP', product: 'SELF-STUDY PHOTOSHOP', time: '2026-07-24T02:00:00Z', old: true, known: false, ad_ref: false } },
    { page_id: 'p7', host: 'www.muntingaklatan.click', path: '/30-cake-h', last_order_at: '2026-07-22T02:00:00Z', state: 'quiet', orders: 0, sales: null, pending: 0, shop: 'Shop PH', people: [],
      pos: { ads: 'GD1', amount: '1049', currency: 'PHP', product: '30 DELICIOUS CAKE', time: '2026-07-22T02:00:00Z', old: true, known: false, ad_ref: true } },
  ],
}
const SHOTS = '../../../output/mockups/'
// ADR-0111: POS shops of the Team; one has lost the key's access. Pasting the key is enough (user 28/11).
// User 01/12: two POS account keys of one Team, one box each and a + for the next.
const posStatus = (confirmed: boolean) => ({ configured: true, key_hint: 'k7Qa', only_ladipage: true,
  keys: [{ id: 'k1', key_hint: 'k7Qa', listing: false, error: '', configured: true, counts_from: '2026-10-29T17:00:00Z', shops: 1 },
         { id: 'k2', key_hint: 'Z9x2', listing: false, error: 'auth_required', configured: true, counts_from: '2026-10-31T17:00:00Z', shops: 1 }], field_map: {}, note_fields: ['ads', 'goi', 'link', 'sach'],
  confirmed_at: confirmed ? '2026-11-28T07:00:00Z' : null, taken_shops: ['3310'], available_shops: [{ shop_id: '5003', name: 'Kho tổng' }], listing: false, key_error: '',
  shops: [{ shop_id: '1021', name: 'Shop PH', currency: 'PHP', enabled: true, key_id: 'k1', key_hint: 'k7Qa', state: 'ok', last_error: '' }, { shop_id: '2077', name: 'Shop MY', currency: 'MYR', enabled: true, key_id: 'k2', key_hint: 'Z9x2', state: 'error', last_error: 'auth_required' }],
  preview: [] })

async function mock(page: Page, role: string, calls: string[]) {
  await page.route('**/api/**', route => {
    const u = new URL(route.request().url()), p = u.pathname
    calls.push(p + u.search)
    if (p.endsWith('/auth/session/')) return route.fulfill({ json: { authenticated: true, auth_method: 'native', employee_uuid: 'qa', display_name: 'QA', capabilities: [] } })
    if (p.endsWith('/crm/context/')) return route.fulfill({ json: { role, employee_uuid: 'qa', team_uuid: 'my', team_read_access: true, teams: teams.map(({ uuid, name, code }) => ({ uuid, name, code })), employees: [], history_window: { min: null, max: null, current_month: '2026-11', unrestricted: true }, can_open_connections: true } })
    if (p.endsWith('/webcake/manage/ladipage/')) return route.fulfill({ json: u.searchParams.get('team') === 'my' ? ladipage : { ...ladipage, pages: [], orders: 0, sales: null, last_order_at: null } })
    if (p.endsWith('/webcake/manage/pos/') || p.endsWith('/webcake/manage/pos/confirm/')) return route.fulfill({ json: posStatus(true) })
    if (p.endsWith('/webcake/manage/pages/')) return route.fulfill({ json: { count: 0, results: [] } })
    if (p.endsWith('/webcake/manage/sweep/')) return route.fulfill({ json: { configured: false, enabled: false, state: 'off' } })
    if (p.endsWith('/webcake/manage/')) return route.fulfill({ json: { teams, people: [], configurations: [], api_filters: [], unverified_pages: 0 } })
    if (p.endsWith('/campaigns/source/')) return route.fulfill({ json: { teams: [] } })
    return route.fulfill({ json: { count: 0, results: [] } })
  })
}

for (const width of [1440, 375]) test(`LadiPage tile in Doanh số at ${width}px: pages with orders and sales per person`, async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message))
  const calls: string[] = []
  await page.setViewportSize({ width, height: 1000 })
  await mock(page, 'leader', calls)
  await page.goto('/crm/webcake?team=my')
  const tiles = page.getByRole('group', { name: 'Nguồn doanh số' })
  await expect(tiles.getByRole('button', { name: /Webcake/ })).toBeVisible()
  await tiles.getByRole('button', { name: /LadiPage/ }).click()
  const panel = page.getByRole('region', { name: 'LadiPage' })
  await expect(panel).toContainText('7 page')
  const table = panel.getByRole('table', { name: 'Page LadiPage' })
  await expect(table).toContainText('denngu.mrecom.store')
  await expect(table).toContainText('Im lặng 3 ngày')
  await expect(table).toContainText('3.045.496')
  await table.getByRole('button', { name: 'denngu.mrecom.store' }).click()
  await expect(table).toContainText('LINHTX')
  await expect(table).toContainText('675.804')
  expect(calls.some(c => c.startsWith('/api/v1/crm/webcake/manage/ladipage/?team=my'))).toBe(true)
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow).toBeLessThanOrEqual(1)
  await page.screenshot({ path: `${SHOTS}ladipage-doanh-so-${width}.png`, fullPage: true })
  await expect(table).toContainText('Shop PH')
  await expect(table.getByRole('columnheader', { name: 'Nhân sự' })).toBeVisible()
  await expect(table).toContainText('LINHTX, DUONG')
  await expect(table).toContainText('đơn gần nhất')
  await expect(table).toContainText('⚠ chưa có mã')
  await expect(table).toContainText('Gửi thẳng')
  await expect(panel).toContainText('2 shop POS')
  await panel.getByRole('button', { name: 'Cách nối POS' }).click()
  await expect(page.getByRole('dialog')).toContainText('API Key')
  await page.getByRole('dialog').getByRole('button', { name: 'Khóa POS' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByLabel('Khóa POS 1', { exact: true })).toHaveAttribute('placeholder', 'Đã lưu · …k7Qa')
  await expect(dialog.getByLabel('Khóa POS 2', { exact: true })).toHaveAttribute('placeholder', 'Đã lưu · …Z9x2')
  await expect(dialog).toContainText('Đang đọc · 1 shop · tính đơn tạo từ')
  await expect(dialog).not.toContainText('Đọc bù ngày')
  await dialog.getByRole('button', { name: '+ Thêm khóa POS' }).click()
  await expect(dialog.getByLabel('Khóa POS 3', { exact: true })).toBeVisible()
  if (width > 560) await expect(dialog.getByRole('table', { name: 'Shop POS' })).toContainText('…Z9x2')  // phone: key column hidden
  const fits = await dialog.locator('.table-wrap').first().evaluate(e => e.scrollWidth - e.clientWidth)
  expect(fits).toBeLessThanOrEqual(1)  // 01/12: no side scroll in the shop table
  const select = await dialog.getByRole('combobox', { name: 'Dùng shop Shop PH' }).evaluate(e => e.getBoundingClientRect().width)
  expect(select).toBeGreaterThanOrEqual(100)
  await expect(dialog.getByRole('table', { name: 'Shop POS' })).toContainText('Khóa mất quyền shop')
  await expect(dialog.getByRole('button', { name: 'Đúng, bắt đầu tính' })).toHaveCount(0)
  await expect(dialog).not.toContainText('Xem thử')
  await expect(dialog.getByRole('combobox', { name: 'Mã Ads' })).toHaveCount(0)
  await expect(dialog).not.toContainText('k7Qa-full')
  const inside = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(inside).toBeLessThanOrEqual(1)
  if (width === 1440) await page.screenshot({ path: `${SHOTS}ladipage-khoa-pos.png` })
  await dialog.getByRole('button', { name: 'Đóng' }).click()
  await table.getByRole('button', { name: 'www.yamanbooks.com' }).click()
  await expect(table).toContainText('Đơn gần nhất trong POS')
  await expect(table).toContainText('1.299 PHP')
  await expect(table).toContainText('đơn cũ, không tính')
  await table.getByRole('button', { name: 'www.muntingaklatan.click' }).first().click()
  await expect(table).toContainText('chưa có mã → vào Cần kiểm tra')
  await expect(table).toContainText('GD1 không phải mã nhân sự')
  await table.getByRole('button', { name: 'www.muntingaklatan.click' }).nth(1).click()
  await expect(table).toContainText('có gợi ý người theo quảng cáo')
  if (width === 1440) await page.screenshot({ path: `${SHOTS}ladipage-trang-tu-pos.png`, fullPage: true })
  expect(errors).toEqual([])
})

test('Every Team has the LadiPage tile, empty until its first order', async ({ page }) => {
  await mock(page, 'leader', [])
  await page.goto('/crm/webcake?team=edu')
  await page.getByRole('group', { name: 'Nguồn doanh số' }).getByRole('button', { name: /LadiPage/ }).click()
  await expect(page.getByRole('region', { name: 'LadiPage' })).toContainText('Chưa có page')
})
