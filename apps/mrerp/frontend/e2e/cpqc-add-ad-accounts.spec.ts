import { test, expect, type Page } from '@playwright/test'

// ADR-0113 (user 28/11/2026): the CPQC source table stays as it is; only "+ Thêm tài khoản" and its popup are new.
const accounts = [81, 84, 85].map((n, i) => ({ account_id: `act_26029714668083${50 + i}`, name: `MR - EDU ${n}`, currency: 'USD', access: 'readable', account_status: 'Hoạt động',
  business: null, last_fetched_at: '2026-11-28T08:03:00Z', error_code: '', error: '', cpqc: 'counting', shared_with: [] }))

async function open(page: Page, manager: boolean, width = 1440, rows: unknown[] = accounts) {
  const posts: unknown[] = []
  await page.setViewportSize({ width, height: 900 })
  await page.route('**/api/**', route => {
    const req = route.request(), u = new URL(req.url()), p = u.pathname
    if (p.endsWith('/auth/session/')) return route.fulfill({ json: { authenticated: true, auth_method: 'native', employee_uuid: 'qa', display_name: 'QA', capabilities: [] } })
    if (p.endsWith('/crm/context/')) return route.fulfill({ json: { role: manager ? 'leader' : 'ads', employee_uuid: 'qa', team_uuid: 'edu', teams: [{ uuid: 'edu', name: 'EDU', code: 'EDU' }], write_teams: [{ uuid: 'edu' }], employees: [], history_window: { min: null, max: null, current_month: '2026-11', unrestricted: true } } })
    if (p.endsWith('/webcake/manage/pages/')) return route.fulfill({ json: { count: 0, results: [] } })
    if (p.endsWith('/webcake/manage/')) return route.fulfill({ json: { teams: [{ uuid: 'edu', name: 'EDU', code: 'EDU', pages: 0, unassigned: 0, attention: 0, last_order_at: null, can_configure: manager, page_search: '' }], people: [], configurations: [], api_filters: [], unverified_pages: 0 } })
    if (p.endsWith('/campaigns/source/accounts/')) {
      posts.push(req.postDataJSON())
      return route.fulfill({ json: { added: 2, backfill: 'Đang đọc chi phí từ đầu tháng cho tài khoản mới.', results: [
        { input: 'act_2894000000000001', account_id: 'act_2894000000000001', state: 'added', name: 'MR - EDU 82', currency: 'USD', timezone: 'Asia/Shanghai', message: '', shared_with: [] },
        { input: '1419000000000002', account_id: 'act_1419000000000002', state: 'reactivated', name: 'MR - EDU 83', currency: 'USD', timezone: 'Asia/Shanghai', message: '', shared_with: ['Trend Ads'] },
        { input: 'act_1799000000000003', account_id: 'act_1799000000000003', state: 'permission', name: '', currency: '', timezone: '', message: 'Trong BM: Người dùng hệ thống → tài khoản đọc của CRM → Thêm tài sản → chọn tài khoản này, quyền "Xem hiệu quả". Rồi bấm thêm lại.', shared_with: [] },
        { input: '12345', account_id: '', state: 'invalid', name: '', currency: '', timezone: '', message: 'ID là "act_" + dãy số, hoặc chỉ dãy số.', shared_with: [] }] } })
    }
    if (p.endsWith('/campaigns/source/')) return route.fulfill({ json: u.searchParams.get('team')
      ? { team: 'edu', can_refresh: manager, source: { fingerprint: 'a1b2c3d4', checked_at: '2026-11-28T08:00:00Z', configured: true, kind: 'own', identity: { id: '6151', name: 'CRM Reader EDU', kind: 'system_user' }, permissions: ['ads_read'] }, accounts: rows }
      : { teams: [{ team: 'edu', configured: true, identity: null, accounts: accounts.length, missing_permission: 0 }] } })
    if (p.endsWith('/facebook/configuration/')) return route.fulfill({ json: { can_configure: manager, can_create: manager, source: 'own', shared_teams: 1, previous: null, can_restore: false } })
    return route.fulfill({ json: { count: 0, results: [], version: '1' } })
  })
  await page.goto('/crm/webcake?team=edu&tab=cpqc')
  await expect(page.locator('table.cpqc-accounts')).toBeVisible()
  return posts
}

test('Leader adds accounts by ID; the table keeps its columns', async ({ page }) => {
  const posts = await open(page, true)
  await expect(page.locator('table.cpqc-accounts thead th')).toHaveText(['Tài khoản QC', 'ID', 'Trạng thái Meta', 'CPQC cho Team', 'Cập nhật'])
  await page.getByRole('button', { name: '+ Thêm tài khoản' }).click()
  const dialog = page.getByRole('dialog', { name: 'Thêm tài khoản quảng cáo' })
  await dialog.getByLabel(/ID tài khoản/).fill('act_2894000000000001\n1419000000000002\nact_1799000000000003\n12345')
  await dialog.getByRole('button', { name: 'Kiểm tra và thêm' }).click()
  await expect(dialog).toContainText('Đã thêm · Đang tính')
  await expect(dialog).toContainText('Đã thêm lại · Đang tính')
  await expect(dialog).toContainText('Chung với Trend Ads')
  await expect(dialog).toContainText('Thiếu quyền')
  await expect(dialog).toContainText('ID sai')
  await expect(dialog).toContainText('Đang đọc chi phí từ đầu tháng')
  expect(posts).toEqual([{ team: 'edu', ids: 'act_2894000000000001\n1419000000000002\nact_1799000000000003\n12345' }])
  await page.screenshot({ path: '../../../output/mockups/them-tk-qc-that-1440.png' })
  await dialog.getByRole('button', { name: 'Xong' }).click()
  await expect(dialog).toHaveCount(0)
})

test('Ads staff do not see the button', async ({ page }) => {
  await open(page, false)
  await expect(page.getByRole('button', { name: '+ Thêm tài khoản' })).toHaveCount(0)
})

test('phone: popup fits without page overflow', async ({ page }) => {
  await open(page, true, 375)
  await page.getByRole('button', { name: '+ Thêm tài khoản' }).click()
  const dialog = page.getByRole('dialog', { name: 'Thêm tài khoản quảng cáo' })
  await dialog.getByLabel(/ID tài khoản/).fill('act_2894000000000001')
  await dialog.getByRole('button', { name: 'Kiểm tra và thêm' }).click()
  await expect(dialog).toContainText('Đã thêm')
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1)
  await page.screenshot({ path: '../../../output/mockups/them-tk-qc-that-375.png' })
})

// User 03/12/2026: the table names why Meta stopped each account instead of one "khóa/tạm dừng" label.
test('a stopped account shows the reason Meta gives', async ({ page }) => {
  const stopped = ['disabled', 'unsettled', 'pending_review', 'grace_period', 'closed', null].map((status, i) => ({ ...accounts[0], account_id: `act_10${i}`, name: `Greek 0${i + 1}`, access: 'inactive', account_status: status, cpqc: 'blocked' }))
  await open(page, true, 1440, [...stopped, accounts[1]])
  const rows = page.locator('table.cpqc-accounts tbody tr')
  await expect(rows.locator('td:nth-child(3)')).toHaveText(['Bị Meta vô hiệu hóa', 'Nợ thanh toán', 'Meta đang xét duyệt', 'Đang ân hạn thanh toán', 'Tài khoản đã đóng', 'Tài khoản bị khóa/tạm dừng', 'Đọc được'])
})
