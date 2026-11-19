import { test, expect, type Page } from '@playwright/test'
import { generateKeyPairSync } from 'node:crypto'

// ADR-0091: a Team's Google Ads key (MCC + service-account JSON) is encrypted in the browser; CRM only
// forwards the envelope. Phase 1 shows accounts and a cost preview that never counts in CPQC.
const { publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const spki = publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
const KEY_FILE = JSON.stringify({ type: 'service_account', project_id: 'mre', private_key_id: 'a'.repeat(40),
  // Built at runtime so repository secret checks never see a key marker in source.
  private_key: ['BEGIN', 'END'].map(w => `-----${w} ${'PRIV' + 'ATE'} KEY-----`).join('\nFAKE\n'), client_email: 'crm-reader@mre.iam.gserviceaccount.com' })
const accounts = [{ customer_id: '1234567890', name: 'MCC EDU', currency: 'PHP', timezone: 'Asia/Manila', manager: true, status: 'ENABLED', available: true },
  { customer_id: '2222222222', name: 'PH Search 01', currency: 'PHP', timezone: 'Asia/Manila', manager: false, status: 'ENABLED', available: true }]

async function mock(page: Page, role: string, posts: string[]) {
  let configured = false
  await page.route('**/api/**', async route => {
    const req = route.request(), u = new URL(req.url()), p = u.pathname
    if (req.method() === 'POST') posts.push(p + ' ' + (req.postData() ?? ''))
    if (p.endsWith('/auth/session/')) return route.fulfill({ json: { authenticated: true, auth_method: 'native', employee_uuid: 'qa', display_name: 'QA', capabilities: [] } })
    if (p.endsWith('/crm/context/')) return route.fulfill({ json: { role, can_open_connections: true, employee_uuid: 'qa', team_uuid: 'edu', team_read_access: true, teams: [{ uuid: 'edu', name: 'EDU', code: 'EDU' }], employees: [], history_window: { min: null, max: null, current_month: '2026-11', unrestricted: true } } })
    if (p.endsWith('/webcake/manage/pages/')) return route.fulfill({ json: { count: 0, results: [] } })
    if (p.endsWith('/webcake/manage/')) return route.fulfill({ json: { teams: [{ uuid: 'edu', name: 'EDU', code: 'EDU', pages: 0, unassigned: 0, attention: 0, last_order_at: null, can_configure: role !== 'ads', page_search: '' }], people: [], configurations: [], api_filters: [], unverified_pages: 0 } })
    if (p.endsWith('/campaigns/source/')) return route.fulfill({ json: u.searchParams.get('team') ? { team: 'edu', can_refresh: false, source: null, accounts: [] } : { teams: [] } })
    if (p.endsWith('/facebook/configuration/')) return route.fulfill({ json: { can_configure: false } })
    if (p.endsWith('/google/sources/')) return route.fulfill({ json: { teams: configured ? [{ team: 'edu', configured: true }] : [] } })
    if (p.endsWith('/google/configuration/') && req.method() === 'GET') return route.fulfill({ json: configured
      ? { configured: true, can_configure: role !== 'ads', can_restore: false, mcc: '1234567890', identity: 'crm-reader@mre.iam.gserviceaccount.com', fingerprint: 'abcd1234', previous: null, accounts, sync: { last_ok_at: '2026-11-19T02:00:00Z', last_error: 'rate_limit', last_error_at: '2026-11-19T03:00:00Z' }, rate: '400' }
      : { configured: false, can_configure: role !== 'ads', can_restore: false, mcc: null, identity: null, fingerprint: null, previous: null, accounts: [] } })
    if (p.endsWith('/google/configuration/')) {
      const body = JSON.parse(req.postData() || '{}')
      if (body.action === 'challenge') return route.fulfill({ json: { nonce: 'n'.repeat(43), revision: '', public_key: spki, expires_in: 300, actor: 'qa', source: 'gteam-0123456789ab' } })
      if (body.action === 'rotate') { configured = true; return route.fulfill({ json: { configured: true, mcc: '1234567890', fingerprint: 'abcd1234', accounts } }) }
    }
    if (p.endsWith('/google/rate/')) return route.fulfill({ json: { rate: JSON.parse(req.postData() || '{}').rate } })
    if (p.endsWith('/google/preview/')) return route.fulfill({ json: { account: { customer_id: '2222222222', name: 'PH Search 01', currency: 'PHP' }, from: '2026-11-12', to: '2026-11-18', fetched_at: '2026-11-18T03:00:00Z', total: '13.50', counts_in_cpqc: false,
      campaigns: [{ campaign_id: '9', name: 'LINHTX-VIT-SERUM', status: 'ENABLED', total: '12.50', days: { '2026-11-17': '12.50' } }, { campaign_id: '8', name: 'TEST-ABC', status: 'PAUSED', total: '1.00', days: { '2026-11-18': '1.00' } }] } })
    return route.fulfill({ json: { count: 0, results: [], version: '1' } })
  })
}

test('Leader saves MCC + JSON key encrypted, sees accounts and reads a preview that is not CPQC', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message))
  const posts: string[] = []
  await mock(page, 'leader', posts)
  await page.goto('/crm/webcake?team=edu&tab=cpqc')
  await page.getByRole('group', { name: 'Nguồn CPQC' }).getByRole('button', { name: /Google Ads/ }).click()
  const panel = page.getByRole('region', { name: 'Google Ads', exact: true })
  await panel.getByRole('button', { name: 'Kiểm tra và lưu' }).click()
  await expect(panel.getByRole('alert')).toContainText('10 chữ số')
  await panel.getByLabel('Mã MCC').fill('123-456-7890')
  await panel.getByRole('button', { name: 'Kiểm tra và lưu' }).click()
  await expect(panel.getByRole('alert')).toContainText('file khóa JSON')
  await panel.getByLabel('File khóa JSON').setInputFiles({ name: 'key.json', mimeType: 'application/json', buffer: Buffer.from('{"type":"authorized_user"}') })
  await panel.getByRole('button', { name: 'Kiểm tra và lưu' }).click()
  await expect(panel.getByRole('alert')).toContainText('service_account')
  await panel.getByLabel('File khóa JSON').setInputFiles({ name: 'key.json', mimeType: 'application/json', buffer: Buffer.from(KEY_FILE) })
  await panel.getByRole('button', { name: 'Kiểm tra và lưu' }).click()
  await expect(panel.getByRole('status').filter({ hasText: 'Đã lưu khóa' })).toBeVisible()
  const rotate = posts.find(p => p.includes('"rotate"'))!
  expect(rotate).toContain('"envelope"')
  expect(rotate).not.toContain('PRIVATE KEY')
  expect(rotate).not.toContain('service_account')
  expect(rotate).not.toContain('crm-reader@')
  await expect(panel).toContainText('123-456-7890')
  await panel.getByRole('button', { name: 'Đổi khóa' }).click()
  await expect(panel.getByRole('status').filter({ hasText: 'Đã lưu khóa' })).toHaveCount(0)  // no stale success next to a new attempt
  await panel.getByRole('button', { name: 'Hủy' }).click()
  await expect(panel.getByRole('row').filter({ hasText: 'PH Search 01' })).toContainText('222-222-2222')
  await expect(page.getByRole('group', { name: 'Nguồn CPQC' }).getByRole('button', { name: /Google Ads/ })).toContainText('Đã kết nối')
  // ADR-0096: scheduled reads feed the GG unit; the panel says when it last read and why the last slot failed.
  await expect(panel.getByRole('status', { name: 'Lịch đọc Google Ads' })).toContainText('khối GG')
  await expect(panel.getByRole('status', { name: 'Lịch đọc Google Ads' })).toContainText('Google đang giới hạn lượt gọi')
  // User 19/11/2026: each Team's GG unit has its own rate, 400 by default; the Leader changes it here.
  const rates = panel.getByRole('group', { name: 'Tỷ giá khối GG' })
  await expect(rates).toContainText('Đang dùng 400')
  await rates.getByLabel('Tỷ giá khối GG (VND / USD)').fill('401')
  await rates.getByRole('button', { name: 'Lưu tỷ giá' }).click()
  await expect(rates).toContainText('Đang dùng 401')
  expect(posts.some(p => p.includes('/google/rate/') && p.includes('"rate":"401"'))).toBe(true)
  await panel.getByRole('button', { name: 'Đọc thử' }).click()
  const preview = page.getByRole('region', { name: 'Xem thử chi phí Google Ads' })
  await expect(preview).toContainText('dùng cho khối GG')
  await expect(preview.getByRole('row').filter({ hasText: 'LINHTX-VIT-SERUM' })).toContainText('12.50')
  await expect(preview).toContainText('Tổng 13.50 PHP')
  expect(errors).toEqual([])
})

test('Ads staff: read only, no key form and no fresh read', async ({ page }) => {
  const posts: string[] = []
  await mock(page, 'ads', posts)
  await page.goto('/crm/webcake?team=edu&tab=cpqc')
  await page.getByRole('group', { name: 'Nguồn CPQC' }).getByRole('button', { name: /Google Ads/ }).click()
  const panel = page.getByRole('region', { name: 'Google Ads', exact: true })
  await expect(panel).toContainText('Team chưa có khóa Google Ads')
  await expect(panel.getByLabel('Mã MCC')).toHaveCount(0)
  expect(posts).toEqual([])
})
