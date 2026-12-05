import { test, expect, type Page } from '@playwright/test'
import { generateKeyPairSync } from 'node:crypto'

// ADR-0080 phases 1–2: "Cấu hình kết nối" — Team list with CPQC source, API tree and source panel.
const seen = { id: 'team:qa', name: 'CRM - EDU', deleted: false, last_received_at: '2026-11-14T03:00:00Z' }
const teams = [{ uuid: 'edu', name: 'EDU', code: 'EDU', pages: 3, unassigned: 1, attention: 0, last_order_at: seen.last_received_at, can_configure: true, page_search: '' },
  { uuid: 'trend', name: 'Trend', code: 'TR', pages: 0, unassigned: 0, attention: 0, last_order_at: null, can_configure: true, page_search: '' }]
const configs = [{ id: 'team:qa', name: 'CRM - EDU', scope: 'team', team_uuid: 'edu', version: 0, can_manage: true, last_seen_pages: 2 },
  { id: 'team:old', name: 'CRM - EDU (cũ)', scope: 'team', team_uuid: 'edu', version: 0, can_manage: true, last_seen_pages: 0 }]
const pages = [
  { page_id: 'p1', team_uuid: 'edu', employee_uuid: 'linh', employee_name: 'Linh QA', name: 'Feng Shui', location: 'https://hdglab1135.online/shui-home', state: 'active', pending: 0, last_received_at: seen.last_received_at, last_order_at: seen.last_received_at, last_api: seen, observed_apis: [seen] },
  { page_id: 'p2', team_uuid: 'edu', employee_uuid: 'linh', employee_name: 'Linh QA', name: 'Phong thủy 2', location: 'https://hdglab1135.online/fengshui-2', state: 'active', pending: 0, last_received_at: seen.last_received_at, last_order_at: seen.last_received_at, last_api: seen, observed_apis: [seen] },
  { page_id: 'p3', team_uuid: 'edu', employee_uuid: null, employee_name: 'Chưa phân bổ', name: 'Tiếng Anh cho bé', location: 'https://hdglab1131.online/english-kids', state: 'attention', pending: 1, last_received_at: null, last_order_at: null, last_api: null, observed_apis: [] }]
const source = {
  team: 'edu', can_refresh: true,
  health: { status: 'partial', schedule_enabled: true, last_success_at: '2026-11-14T08:05:00Z', last_fetched_at: '2026-11-14T08:04:00Z', next_run_at: '2026-11-14T10:00:00Z', error_code: '', error: '', missing_permission: 1, accounts: 2 },
  source: { fingerprint: 'a1b2c3d4', checked_at: null, configured: true, kind: 'shared', shared_teams: 3 },
  accounts: [
    { account_id: 'act_2500020573817652', name: 'MR - EDU 110', currency: 'USD', access: 'unknown', account_status: null, business: null, last_fetched_at: '2026-11-14T02:04:00Z', error_code: '', error: '', cpqc: 'counting', shared_with: [] },
    { account_id: 'act_1831646914848749', name: 'MR - EDU 115', currency: 'USD', access: 'missing_permission', account_status: null, business: null, last_fetched_at: null, error_code: 'permission', error: 'Nguồn không có quyền đọc tài khoản này.', cpqc: 'blocked', shared_with: [] }]}
const refreshed = { ...source, source: { fingerprint: 'a1b2c3d4', checked_at: '2026-11-14T04:00:00Z', configured: true, kind: 'shared', shared_teams: 3, identity: { id: '122129416923024771', name: 'EDU', kind: 'system_user' }, app: { id: '1287450093312214', name: 'MRE CRM Reader' }, permissions: ['ads_read', 'public_profile', 'ads_management'], businesses: [{ id: '1029384756', name: 'MR ECOM BM' }] },
  accounts: [{ ...source.accounts[0], access: 'readable', business: { id: '1029384756', name: 'MR ECOM BM' }, shared_with: ['Trend'] }, source.accounts[1]] }

type Perms = { can_configure: boolean; can_create?: boolean; source?: 'shared' | 'own'; shared_teams?: number }
const publicKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ type: 'spki', format: 'der' }).toString('base64')

async function mock(page: Page, opts: { sourceStatus?: number; canConfigure?: boolean; perms?: Perms; own?: boolean } = {}) {
  const calls: { method: string; path: string; body?: unknown }[] = []
  let own = !!opts.own
  await page.route('**/api/v1/crm/**', async route => {
    const req = route.request(), u = new URL(req.url()), path = u.pathname
    calls.push({ method: req.method(), path, body: req.method() === 'POST' ? req.postDataJSON() : undefined })
    if (path.endsWith('/webcake/manage/pages/')) return route.fulfill({ json: { count: pages.length, results: pages } })
    if (path.endsWith('/webcake/manage/')) return route.fulfill({ json: { teams, people: [{ uuid: 'linh', name: 'Linh QA', source_code: 'LINHTX', team_uuid: 'edu' }], configurations: configs, api_filters: [seen], unverified_pages: 1 } })
    if (path.endsWith('/campaigns/source/')) {
      if (opts.sourceStatus) return route.fulfill({ status: opts.sourceStatus, json: { detail: 'Không có quyền' } })
      if (req.method() === 'POST') return route.fulfill({ json: own ? { ...refreshed, source: { ...refreshed.source, kind: 'own', shared_teams: 1 } } : refreshed })
      if (u.searchParams.get('team')) return route.fulfill({ json: own ? { ...source, source: { ...source.source, fingerprint: 'e5f6a7b8', kind: 'own', shared_teams: 1 } } : source })
      return route.fulfill({ json: { teams: [{ team: 'edu', configured: true, identity: { id: '122129416923024771', name: 'EDU' }, accounts: 2, missing_permission: 1 }, { team: 'trend', configured: false, identity: null, accounts: 0, missing_permission: 0 }] } })
    }
    if (path.endsWith('/facebook/configuration/')) {
      const body = req.method() === 'POST' ? req.postDataJSON() : null
      if (body?.action === 'challenge') return route.fulfill({ json: { nonce: 'n'.repeat(43), revision: 'c'.repeat(64), public_key: publicKey, expires_in: 300, actor: 'me', source: body.mode === 'create' ? 'team-0123456789ab' : 'legacy' } })
      if (body?.action === 'remove' || body?.action === 'restore') { own = false; return route.fulfill({ json: { configured: true, restored: body.action === 'restore', revision: 'a'.repeat(64), source: 'shared', accounts: null } }) }
      if (body?.action === 'rotate') { own = true; return route.fulfill({ json: { configured: true, revision: 'd'.repeat(64), source: 'own', accounts: { added: 2, removed: 0, kept: 0 } } }) }
      return route.fulfill({ json: own ? { can_configure: true, can_create: false, source: 'own', shared_teams: 1, previous: { fingerprint: 'a1b2c3d4', saved_at: '2026-11-18T07:00:00Z', kind: 'shared' }, can_restore: true } : opts.perms ?? { can_configure: !!opts.canConfigure, source: 'shared', shared_teams: 3 } })
    }
    return route.fulfill({ status: 404, json: {} })
  })
  return calls
}

test('team list shows CPQC source; team shows API tree and source panel', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message))
  const calls = await mock(page)
  await page.goto('/e2e/fixtures/webcake-management-qa.html')
  await page.getByRole('button', { name: /^Tất cả Team/ }).click()
  await expect(page.locator('.wc-heading h1')).toHaveText('Cấu hình kết nối')
  const edu = page.getByRole('row').filter({ hasText: 'EDU' }).first()
  await expect(edu).toContainText('EDU')
  await expect(edu).toContainText('1 thiếu quyền')
  await expect(page.getByRole('row').filter({ hasText: 'Trend' })).toContainText('Chưa có')
  await edu.getByRole('button', { name: 'Xem page' }).click()

  // Tree: API → nhân sự → page, including an API with no pages and the unverified bucket.
  const tree = page.locator('table.wc-tree')
  await expect(tree.locator('.wc-api-row')).toHaveText([/CRM - EDU2 nhân sự|CRM - EDU1 nhân sự · 2 page/, /CRM - EDU \(cũ\)0 nhân sự · 0 page/, /Chưa xác minh API1 nhân sự · 1 page/])
  await expect(tree.locator('.wc-person-row')).toHaveText([/Linh QA · 2 page/, /Chưa có đơn · chia đơn theo mã Ads · 1 page/])
  await expect(tree.getByText('Chưa có page nào gửi đơn qua API này')).toBeVisible()
  await tree.getByRole('button', { name: 'CRM - EDU', exact: true }).click()
  await expect(tree.getByText('Feng Shui', { exact: true })).toBeHidden()
  await tree.getByRole('button', { name: 'CRM - EDU', exact: true }).click()
  await expect(tree.getByText('Feng Shui', { exact: true })).toBeVisible()
  await expect(tree.getByRole('button', { name: 'Phân bổ', exact: true })).toHaveCount(0)  // 28/11: pages sort themselves by order

  // Sales and CPQC are separate tabs; the CPQC tab hides the page tools.
  await expect(page.locator('section.cpqc-source')).toHaveCount(0)
  await page.getByRole('button', { name: 'CPQC', exact: true }).click()
  await expect(page).toHaveURL(/tab=cpqc/)
  await expect(page.locator('table.wc-tree')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Gắn page mới' })).toHaveCount(0)
  // A never-checked source is read once automatically for a manager; the token is never shown.
  const panel = page.locator('section.cpqc-source')
  // ADR-0124: one box per token, like the POS keys; Token 1 shows who the token is and its BM.
  const first = panel.getByRole('group', { name: 'Token 1' })
  await expect(first).toContainText('EDU · System User · ID 122129416923024771')
  await expect(first).toContainText('BM: MR ECOM BM · ID 1029384756')
  await expect(panel).toContainText('MR ECOM BM · ID 1029384756')
  await expect(panel).toContainText('MRE CRM Reader · App ID 1287450093312214')
  await expect(panel).not.toContainText('a1b2c3d4')  // a read-only viewer sees no fingerprint
  await expect(panel.getByRole('note').filter({ hasText: 'ngoài ads_read' })).toContainText('ads_management')
  await expect(panel.locator('.cpqc-kv .cpqc-tag.warn')).toHaveText(['ads_management'])
  await expect(panel.locator('.cpqc-health')).toContainText('Thiếu quyền một số tài khoản')
  await expect(panel.locator('.cpqc-health')).toContainText('1/2 tài khoản thiếu quyền')
  await expect(panel.locator('table.cpqc-accounts tbody tr td:first-child strong')).toHaveText(['MR - EDU 110', 'MR - EDU 115'])
  await expect(panel.getByRole('row').filter({ hasText: 'MR - EDU 115' })).toContainText('Thiếu quyền')
  await expect(panel.getByRole('row').filter({ hasText: 'MR - EDU 110' })).toContainText('Chung với Trend')
  const refreshes = () => calls.filter(c => c.method === 'POST' && c.path.endsWith('/campaigns/source/'))
  expect(refreshes()).toEqual([{ method: 'POST', path: '/api/v1/crm/campaigns/source/', body: { team: 'edu', action: 'refresh' } }])
  await panel.getByRole('button', { name: 'Kiểm tra quyền' }).click()
  await expect.poll(() => refreshes().length).toBe(2)
  await expect(panel.locator('.cpqc-note').first()).toContainText('Chỉ xem')

  // Token buttons only for whom the server allows them; the shared source is labelled.
  await expect(panel).toContainText('Token chung · 3 Team')
  await expect(panel.getByRole('button', { name: 'Đổi token' })).toHaveCount(0)
  await expect(panel.locator('input[type=password], textarea')).toHaveCount(0)
  // The account table speaks for itself; no extra reminder line under it (18/11).
  await expect(panel).not.toContainText('không tính được CPQC. Chủ tài khoản')

  for (const width of [1360, 390]) { await page.setViewportSize({ width, height: 900 }); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy(); if (process.env.CONNECTION_SHOTS) await page.screenshot({ path: `${process.env.CONNECTION_SHOTS}/team-${width}.png`, fullPage: true }) }
  expect(errors).toEqual([])
})

test('roles without CPQC access keep the Webcake tree and hide the source panel', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message))
  await mock(page, { sourceStatus: 403 })
  await page.goto('/e2e/fixtures/webcake-management-qa.html')
  await expect(page.locator('table.wc-tree .wc-api-row').first()).toBeVisible()
  await expect(page.locator('section.cpqc-source')).toHaveCount(0)
  await page.getByRole('button', { name: /^Tất cả Team/ }).click()
  await expect(page.getByRole('columnheader', { name: 'Nguồn CPQC' })).toHaveCount(0)
  expect(errors).toEqual([])
})

test('a Team never replaces the shared token from its own panel', async ({ page }) => {
  // On the shared token, Token 1's box gives the Team its own token (18/11); others keep theirs.
  await mock(page, { perms: { can_configure: true, can_create: true, source: 'shared', shared_teams: 3 } })
  await page.goto('/e2e/fixtures/webcake-management-qa.html')
  await page.getByRole('button', { name: 'CPQC', exact: true }).click()
  const panel = page.locator('section.cpqc-source')
  await expect(panel.getByRole('button', { name: 'Thêm token riêng' })).toHaveCount(1)
  await expect(panel.getByRole('button', { name: 'Đổi token' })).toHaveCount(0)
  await expect(panel.getByLabel('Token riêng cho Team')).toBeVisible()
  await expect(panel.getByRole('button', { name: '+ Thêm token' })).toHaveCount(0)  // extra tokens only on an own token
  await expect(panel.getByRole('note').filter({ hasText: 'Token chung đang dùng' })).toHaveCount(0)
})

test('Leader moves the Team to its own token; the token never leaves the browser in clear', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message))
  const calls = await mock(page, { perms: { can_configure: false, can_create: true, source: 'shared', shared_teams: 3 } })
  await page.goto('/e2e/fixtures/webcake-management-qa.html')
  await page.getByRole('button', { name: 'CPQC', exact: true }).click()
  const panel = page.locator('section.cpqc-source')
  const fake = 'FAKE_QA_TEAM_TOKEN_' + 'x'.repeat(24)
  await panel.getByLabel('Token riêng cho Team').fill(fake)
  await panel.getByRole('button', { name: 'Thêm token riêng' }).click()
  await expect(panel).toContainText('Token riêng của Team')
  await expect(panel.locator('input[type=password]')).toHaveCount(1)
  await expect(panel.locator('input[type=password]')).toHaveValue('')
  await expect(panel.locator('input[type=password]')).toHaveAttribute('placeholder', /^Đã lưu · mã [0-9a-f]{8}$/)  // the mock's refresh answers with its own fingerprint
  const posts = calls.filter(c => c.method === 'POST' && c.path.endsWith('/facebook/configuration/'))
  expect(posts.map(c => (c.body as { action: string }).action)).toEqual(['challenge', 'rotate'])
  expect(posts[0].body).toEqual({ team: 'edu', action: 'challenge', mode: 'create' })
  expect((posts[1].body as { source: string }).source).toBe('team-0123456789ab')
  expect(JSON.stringify(calls)).not.toContain(fake)
  await expect(panel.getByRole('button', { name: 'Đổi token' })).toBeVisible()
  expect(errors).toEqual([])
})

test('Leader switches back after the first token change; the Team reads with the earlier token again', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message))
  const calls = await mock(page, { own: true })
  await page.goto('/e2e/fixtures/webcake-management-qa.html?tab=cpqc')
  const panel = page.locator('section.cpqc-source')
  await expect(panel).toContainText('Token riêng của Team')
  await expect(panel.getByRole('button', { name: 'Xóa', exact: true })).toHaveCount(0)  // the only token: nothing to promote
  await panel.getByRole('button', { name: 'Quay lại token trước' }).click()
  await expect(panel.getByRole('group', { name: 'Xác nhận quay lại token trước' })).toContainText('Chi phí đã lấy giữ nguyên')
  await panel.getByRole('button', { name: 'Xác nhận quay lại' }).click()
  await expect(panel).toContainText('Đã quay lại token trước')
  await expect(panel).toContainText('Token chung · 3 Team')
  expect(calls.filter(c => c.method === 'POST' && c.path.endsWith('/facebook/configuration/')).map(c => c.body)).toEqual([{ team: 'edu', action: 'restore' }])
  expect(errors).toEqual([])
})

test('Team list counts LadiPage pages, so a LadiPage-only Team never reads "0 page"', async ({ page }) => {
  // User 04/12/2026: Thái had 381 LadiPage pages while the list said "0 page".
  await mock(page)
  await page.route('**/api/v1/crm/webcake/manage/', route => route.fulfill({ json: { teams: [teams[0], { ...teams[1], ladipage_pages: 381 }], people: [], configurations: configs, api_filters: [seen], unverified_pages: 1 } }))
  await page.goto('/e2e/fixtures/webcake-management-qa.html')
  const list = page.locator('.cx-team')
  const edu = list.filter({ hasText: 'EDU' })
  await expect(edu.locator('.cx-team-src')).toHaveText(['3 page · 1 khóa Team'])
  // One line per source: the text never runs under the Facebook/Google marks.
  const [text, marks] = [await edu.locator('.cx-team-text').boundingBox(), await edu.locator('.cx-minis').boundingBox()]
  expect(text!.x + text!.width).toBeLessThanOrEqual(marks!.x)
  const trend = list.filter({ hasText: 'Trend' })
  await expect(trend.locator('.cx-team-src')).toHaveText(['381 page'])
  await expect(trend.locator('.cx-team-src svg')).toHaveAttribute('aria-label', 'LadiPage')
  await expect(trend).not.toContainText('0 page')
  await trend.click()
  await expect(page.locator('.cx-head p')).toContainText('381 page LadiPage')
  await page.screenshot({ path: 'test-results/team-list-ladipage.png', clip: { x: 0, y: 0, width: 300, height: 260 } })
})
