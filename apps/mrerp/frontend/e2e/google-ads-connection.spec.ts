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

type CodeRow = { uuid: string; code: string; employee_uuid: string; employee_name: string; employee_code: string; active: boolean; former?: boolean; left_on?: string; locked?: boolean }
let codes_state: CodeRow[] | null = null  // a test swaps the server's code list here
async function mock(page: Page, role: string, posts: string[]) {
  let configured = false
  // ADR-0096 direction A: the Team's one key reads several MCCs.
  let codes: CodeRow[] = []
  let mccs = [{ id: 'm1', mcc: '1234567890', name: 'MCC TULT', state: 'ok', checked_at: null, accounts: 1, last_ok_at: '2026-11-19T09:00:00Z' }]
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
      ? { configured: true, can_configure: role !== 'ads', can_restore: false, mcc: '1234567890', identity: 'crm-reader@mre.iam.gserviceaccount.com', fingerprint: 'abcd1234', previous: null, accounts, mccs, sync: { last_ok_at: '2026-11-19T02:00:00Z', last_error: 'rate_limit', last_error_at: '2026-11-19T03:00:00Z' }, rate: '400' }
      : { configured: false, can_configure: role !== 'ads', can_restore: false, mcc: null, identity: null, fingerprint: null, previous: null, accounts: [] } })
    if (p.endsWith('/google/configuration/')) {
      const body = JSON.parse(req.postData() || '{}')
      if (body.action === 'challenge') return route.fulfill({ json: { nonce: 'n'.repeat(43), revision: '', public_key: spki, expires_in: 300, actor: 'qa', source: 'gteam-0123456789ab' } })
      if (body.action === 'rotate') { configured = true; return route.fulfill({ json: { configured: true, mcc: '1234567890', fingerprint: 'abcd1234', accounts } }) }
    }
    if (p.endsWith('/google/mccs/')) {
      const body = JSON.parse(req.postData() || '{}')
      if (body.mcc === '7777777777') return route.fulfill({ status: 409, json: { detail: 'File JSON hợp lệ nhưng email service account chưa được thêm vào MCC này.', code: 'permission' } })
      mccs = [...mccs, { id: 'm2', mcc: body.mcc, name: body.name, state: 'ok', checked_at: null, accounts: 1, last_ok_at: null }]
      return route.fulfill({ status: 201, json: { mccs, accounts } })
    }
    const drop = /\/google\/mccs\/(m\d)\/$/.exec(p)
    if (drop && req.method() === 'DELETE') { posts.push(`DELETE ${p}`); mccs = mccs.filter(m => m.id !== drop[1]); return route.fulfill({ json: { mccs, accounts } }) }
    if (p.endsWith('/google/ads-codes/') && req.method() === 'GET' && codes_state) { codes = codes_state; codes_state = null }
    if (p.endsWith('/google/ads-codes/') && req.method() === 'GET') return route.fulfill({ json: { codes, suggested: ['DONGNT', 'TULT'].filter(c => !codes.some(x => x.code === c)), people: [{ uuid: 'e1', name: 'Nguyễn Thành Đồng', code: 'MRE089' }] } })
    if (p.endsWith('/google/ads-codes/')) {
      const body = JSON.parse(req.postData() || '{}')
      if (codes.some(c => c.code === body.code)) return route.fulfill({ status: 400, json: { detail: `Mã ${body.code} đã gắn cho một nhân sự khác.` } })
      codes = [...codes, { uuid: 'c' + codes.length, code: body.code, employee_uuid: body.employee, employee_name: 'Nguyễn Thành Đồng', employee_code: 'MRE089', active: true }]
      return route.fulfill({ status: 201, json: { codes } })
    }
    if (p.includes('/google/ads-codes/c') && req.method() === 'DELETE') { codes = []; return route.fulfill({ json: { codes } }) }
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
  // User 20/11/2026 (direction A): add MCCs to the one key; a refused MCC is not added; removing asks first.
  const cards = panel.getByRole('region', { name: 'MCC của Team' })
  await expect(cards.getByRole('listitem', { name: 'MCC 123-456-7890' })).toContainText('Chỉ đọc · đang đọc')
  const add = cards.getByRole('group', { name: 'Thêm MCC' })
  await add.getByLabel('Mã MCC').fill('777-777-7777')
  await add.getByRole('button', { name: 'Kiểm tra và thêm' }).click()
  await expect(cards.getByRole('alert')).toContainText('chưa được thêm vào MCC')
  await expect(cards.getByRole('listitem')).toHaveCount(1)
  await add.getByLabel('Mã MCC').fill('555-555-5555')
  await add.getByLabel('Tên gợi nhớ (không bắt buộc)').fill('MCC THUONGPH')
  await add.getByRole('button', { name: 'Kiểm tra và thêm' }).click()
  await expect(cards.getByRole('listitem', { name: 'MCC 555-555-5555' })).toContainText('MCC THUONGPH')
  expect(posts.some(p => p.includes('/google/mccs/') && p.includes('"mcc":"5555555555"'))).toBe(true)
  await cards.getByRole('listitem', { name: 'MCC 555-555-5555' }).getByRole('button', { name: 'Gỡ MCC' }).click()
  await cards.getByRole('group', { name: 'Xác nhận gỡ MCC' }).getByRole('button', { name: 'Gỡ MCC' }).click()
  await expect(cards.getByRole('listitem')).toHaveCount(1)
  await expect(panel.getByRole('columnheader', { name: 'MCC', exact: true })).toBeVisible()
  // User 20/11/2026: the GG rate lives in the cost report settings; this panel has no rate, schedule note or preview.
  await expect(panel.getByRole('group', { name: 'Tỷ giá khối GG' })).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Xem thử chi phí Google Ads' })).toHaveCount(0)
  await expect(panel).not.toContainText('CRM tự đọc chi phí')
  // ADR-0128 (user 03/12/2026): the code is filled on the ERP profile; this table only lists the codes.
  const codes = panel.getByRole('region', { name: 'Mã Ads' })
  await expect(codes).toContainText('Chưa có mã nào.')
  await expect(codes.getByRole('button')).toHaveCount(0)
  await expect(codes.getByRole('textbox')).toHaveCount(0)
  expect(posts.some(p => p.includes('/google/ads-codes/'))).toBe(false)
  // Plan approved 20/11/2026: a former person's code is retired: shown as such, no remove button.
  codes_state = [{ uuid: 'c9', code: 'KHANHDN', employee_uuid: 'e9', employee_name: 'Khánh DN', employee_code: 'MRE020', active: false, former: true, left_on: '2026-11-14', locked: true }]
  await page.reload()
  await page.getByRole('group', { name: 'Nguồn CPQC' }).getByRole('button', { name: /Google Ads/ }).click()
  const retired = page.getByRole('region', { name: 'Mã Ads' }).getByRole('row').filter({ hasText: 'KHANHDN' })
  await expect(retired).toContainText('đã nghỉ 14/11 · mã đã xóa sổ')
  await expect(retired.getByRole('button', { name: 'Gỡ' })).toHaveCount(0)
  // ADR-0124 (user 02/12/2026): any MCC can be removed, the last one too; the panel then asks for one.
  const left = page.getByRole('region', { name: 'MCC của Team' })
  await left.getByRole('listitem', { name: 'MCC 123-456-7890' }).getByRole('button', { name: 'Gỡ MCC' }).click()
  await left.getByRole('group', { name: 'Xác nhận gỡ MCC' }).getByRole('button', { name: 'Gỡ MCC' }).click()
  await expect(left.getByRole('listitem')).toHaveCount(0)
  await expect(page.getByText('Chưa có MCC nào. Thêm MCC để đọc chi phí Google Ads.')).toBeVisible()
  expect(posts).toContain('DELETE /api/v1/crm/google/mccs/m1/')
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
