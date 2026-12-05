import { test, expect, type Page } from '@playwright/test'
import { generateKeyPairSync } from 'node:crypto'

// ADR-0124 (user 02/12/2026): "team thái lan có 2 BM… sửa thành giống ladipage doanh số (nhập nhiều key POS)" and
// "quản lý thêm xóa được bất cứ BM nào". One box per token; the token itself never comes back to the browser.
const publicKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
const BM2 = '11111111-2222-4333-8444-555555555555'
const row = (id: string, name: string, token?: string) => ({ account_id: id, name, currency: 'USD', access: 'readable', account_status: 'Hoạt động',
  business: null, last_fetched_at: '2026-12-02T08:00:00Z', error_code: '', error: '', cpqc: 'counting', shared_with: [], ...(token ? { token } : {}) })

async function open(page: Page, { manager = true, extra = false, width = 1440 } = {}) {
  const state = { extra, calls: [] as { path: string; body: unknown }[] }
  await page.setViewportSize({ width, height: 900 })
  await page.route('**/api/**', route => {
    const req = route.request(), u = new URL(req.url()), p = u.pathname
    if (req.method() === 'POST') state.calls.push({ path: p, body: req.postDataJSON() })
    if (p.endsWith('/auth/session/')) return route.fulfill({ json: { authenticated: true, auth_method: 'native', employee_uuid: 'qa', display_name: 'QA', capabilities: [] } })
    if (p.endsWith('/crm/context/')) return route.fulfill({ json: { role: manager ? 'leader' : 'ads', employee_uuid: 'qa', team_uuid: 'th', teams: [{ uuid: 'th', name: 'Thái Lan', code: 'TH' }], write_teams: [{ uuid: 'th' }], employees: [], history_window: { min: null, max: null, current_month: '2026-12', unrestricted: true } } })
    if (p.endsWith('/webcake/manage/pages/')) return route.fulfill({ json: { count: 0, results: [] } })
    if (p.endsWith('/webcake/manage/')) return route.fulfill({ json: { teams: [{ uuid: 'th', name: 'Thái Lan', code: 'TH', pages: 0, unassigned: 0, attention: 0, last_order_at: null, can_configure: manager, page_search: '' }], people: [], configurations: [], api_filters: [], unverified_pages: 0 } })
    if (p.endsWith('/campaigns/source/')) {
      if (!u.searchParams.get('team') && req.method() === 'GET') return route.fulfill({ json: { teams: [{ team: 'th', configured: true, identity: null, accounts: 2, missing_permission: 0 }] } })
      const tokens = [{ id: null, label: 'Token 1', fingerprint: 'a1b2c3d4', accounts: state.extra ? 2 : 3, checked_at: '2026-12-02T08:00:00Z', status: 'ok',
        identity: { id: '6151', name: 'CRM Reader TH', kind: 'system_user' }, businesses: [{ id: '1001', name: 'BM Thái 1' }] }]
      if (state.extra) tokens.push({ id: BM2, label: 'Token 2', fingerprint: 'b5c6d7e8', accounts: 1, checked_at: '2026-12-02T08:00:00Z', status: 'ok',
        identity: { id: '6152', name: 'CRM Reader TH2', kind: 'system_user' }, businesses: [{ id: '2002', name: 'BM Thái 2' }] })
      return route.fulfill({ json: { team: 'th', can_refresh: manager, source: { fingerprint: 'a1b2c3d4', checked_at: '2026-12-02T08:00:00Z', configured: true, kind: 'own', shared_teams: 1,
        identity: { id: '6151', name: 'CRM Reader TH', kind: 'system_user' }, permissions: ['ads_read'], businesses: tokens.flatMap(t => t.businesses) },
        accounts: state.extra ? [row('act_1', 'TH 01'), row('act_9', 'TH 09'), row('act_5', 'TH 05', 'Token 2')] : [row('act_1', 'TH 01'), row('act_9', 'TH 09')], tokens } })
    }
    if (p.endsWith('/facebook/configuration/')) {
      if (req.method() === 'POST') {
        const body = req.postDataJSON()
        if (body.action === 'challenge') return route.fulfill({ json: { nonce: 'n'.repeat(43), revision: 'c'.repeat(64), public_key: publicKey, expires_in: 300, actor: 'qa', source: 'team-bbbbbbbbbbbb' } })
        if (body.action === 'rotate') { state.extra = true; return route.fulfill({ json: { configured: true, revision: 'd'.repeat(64), source: 'own', token: BM2, accounts: { added: 1, removed: 0, kept: 1 } } }) }
        if (body.action === 'remove') { state.extra = false; return route.fulfill({ json: { configured: true, source: 'own' } }) }
      }
      return route.fulfill({ json: { can_configure: manager, can_create: false, source: 'own', shared_teams: 1, previous: null, can_restore: false, max_tokens: 10, can_add: manager,
        tokens: state.extra ? [{ id: BM2, label: 'Token 2', fingerprint: 'b5c6d7e8', previous: null, can_restore: false, can_configure: manager, can_remove: manager }] : [] } })
    }
    return route.fulfill({ json: { count: 0, results: [], version: '1' } })
  })
  await page.goto('/crm/webcake?team=th&tab=cpqc')
  await expect(page.locator('section.cpqc-source').getByRole('group', { name: 'Token 1' })).toBeVisible()
  return state
}
const config = (state: { calls: { path: string; body: unknown }[] }) => state.calls.filter(c => c.path.endsWith('/facebook/configuration/')).map(c => c.body)

test('Leader adds a second BM token next to the first; both BMs stay and the token never comes back', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message))
  const state = await open(page)
  const panel = page.locator('section.cpqc-source')
  await expect(panel.getByRole('group', { name: 'Token 1' })).toContainText('BM: BM Thái 1 · ID 1001')
  await panel.getByRole('button', { name: '+ Thêm token' }).click()
  const box = panel.getByRole('group', { name: 'Token 2' })
  const fake = 'FAKE_QA_BM2_TOKEN_' + 'z'.repeat(24)
  await box.getByLabel('Token 2').fill(fake)
  await box.getByRole('button', { name: 'Lưu' }).click()
  await expect(panel.getByRole('status').filter({ hasText: 'Đã thêm Token 2.' })).toBeVisible()
  expect(config(state).map(b => (b as { action: string }).action)).toEqual(['challenge', 'rotate'])
  expect(config(state)[0]).toEqual({ team: 'th', action: 'challenge', mode: 'add' })
  expect((config(state)[1] as { source: string }).source).toBe('team-bbbbbbbbbbbb')
  // Two boxes now, each with its own BM; the account table says which token reads each account.
  await expect(panel.getByRole('group', { name: 'Token 2' })).toContainText('BM: BM Thái 2 · ID 2002')
  await expect(panel.getByRole('group', { name: 'Token 2' }).getByLabel('Token 2')).toHaveAttribute('placeholder', 'Đã lưu · mã b5c6d7e8')
  await expect(panel).toContainText('Token riêng của Team · 2 token')
  await expect(panel.locator('table.cpqc-accounts thead th')).toContainText(['Token'])
  await expect(panel.getByRole('row').filter({ hasText: 'TH 05' })).toContainText('Token 2')
  await expect(panel.getByRole('row').filter({ hasText: 'TH 01' })).toContainText('Token 1')
  expect(JSON.stringify(state.calls)).not.toContain(fake)
  expect(await page.content()).not.toContain(fake)
  // Each box is checked on its own.
  await panel.getByRole('group', { name: 'Token 2' }).getByRole('button', { name: 'Kiểm tra quyền' }).click()
  await expect.poll(() => state.calls.filter(c => c.path.endsWith('/campaigns/source/')).map(c => c.body)).toContainEqual({ team: 'th', action: 'refresh', token: BM2 })
  expect(errors).toEqual([])
})

test('any token can be removed: Token 2 by its id, Token 1 promotes Token 2', async ({ page }) => {
  const state = await open(page, { extra: true })
  const panel = page.locator('section.cpqc-source')
  await panel.getByRole('group', { name: 'Token 2' }).getByRole('button', { name: 'Xóa', exact: true }).click()
  const ask = panel.getByRole('group', { name: 'Xác nhận xóa Token 2' })
  await expect(ask).toContainText('chi phí đã tính vẫn giữ')
  await ask.getByRole('button', { name: 'Xóa token' }).click()
  await expect(panel.getByRole('status').filter({ hasText: 'Đã xóa Token 2.' })).toBeVisible()
  expect(config(state)).toEqual([{ team: 'th', action: 'remove', token: BM2 }])
  await expect(panel.getByRole('group', { name: 'Token 2' })).toHaveCount(0)
  await expect(panel.getByRole('group', { name: 'Token 1' }).getByRole('button', { name: 'Xóa', exact: true })).toHaveCount(0)  // the last token

  state.extra = true; state.calls.length = 0
  await page.reload()
  await panel.getByRole('group', { name: 'Token 1' }).getByRole('button', { name: 'Xóa', exact: true }).click()
  const first = panel.getByRole('group', { name: 'Xác nhận xóa Token 1' })
  await expect(first).toContainText('Token 2 lên làm Token 1')
  await first.getByRole('button', { name: 'Hủy' }).click()
  await expect(first).toHaveCount(0)
  expect(config(state)).toEqual([])
  await panel.getByRole('group', { name: 'Token 1' }).getByRole('button', { name: 'Xóa', exact: true }).click()
  await panel.getByRole('group', { name: 'Xác nhận xóa Token 1' }).getByRole('button', { name: 'Xóa token' }).click()
  await expect(panel.getByRole('status').filter({ hasText: 'Đã xóa Token 1. Token 2 lên làm Token 1.' })).toBeVisible()
  expect(config(state)).toEqual([{ team: 'th', action: 'remove' }])
})

test('Ads staff only read: no token inputs, no add or remove', async ({ page }) => {
  await open(page, { manager: false, extra: true })
  const panel = page.locator('section.cpqc-source')
  await expect(panel.getByRole('group', { name: 'Token 2' })).toContainText('BM Thái 2')
  await expect(panel.locator('input[type=password]')).toHaveCount(0)
  await expect(panel.getByRole('button', { name: '+ Thêm token' })).toHaveCount(0)
  await expect(panel.getByRole('button', { name: 'Xóa', exact: true })).toHaveCount(0)
  await expect(panel).not.toContainText('b5c6d7e8')
})

test('phone: token boxes fit without page overflow', async ({ page }) => {
  await open(page, { extra: true, width: 375 })
  const panel = page.locator('section.cpqc-source')
  await panel.getByRole('button', { name: '+ Thêm token' }).click()
  await expect(panel.getByRole('group', { name: 'Token 3' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
  if (process.env.TOKEN_SHOTS) await page.screenshot({ path: `${process.env.TOKEN_SHOTS}/tokens-375.png`, fullPage: true })
})
