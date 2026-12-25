import { expect, test, type Page } from '@playwright/test'
import path from 'node:path'

// ADR 20261225-quy-rieng-cho-yeu-cau: the Quỹ tab of Yêu cầu, with a mocked API. Its funds are not those of Đổi thưởng.
const API = '/api/v1/approvals/funds/'
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
const keepers = [['k1', 'DEMO01', 'Demo Giữ Quỹ Một'], ['k2', 'DEMO02', 'Demo Giữ Quỹ Hai']].map(([uuid, employee_code, display_name]) => ({ uuid, employee_code, display_name, team_name: 'BackOffice' }))
type Who = 'boss' | 'hr' | 'keeper' | 'staff'
type Fund = { uuid: string; name: string; amount: number; role: string; status: string; note: string; keeper: typeof keepers[number] }
const fund = (uuid: string, name: string, amount: number, role: string, keeper = 0, status = 'active'): Fund => ({ uuid, name, amount, role, status, note: uuid === 'f2' ? 'Chi hằng tuần' : '', keeper: keepers[keeper] })
const FULL = [fund('f1', 'Quỹ gốc', -1200000, 'root', 1), fund('f2', 'Quỹ nguyên liệu', 350000, 'material'), fund('f3', 'Hành chính nhân sự', 2400000, 'admin', 1), fund('f4', 'Quỹ sự kiện', 860000, ''), fund('f5', 'Quỹ dự phòng', 0, '', 1, 'paused')]
const field = (body: string, name: string) => body.match(new RegExp(`name="${name}"\\r\\n\\r\\n([^\\r]*)`))?.[1]
const shoot = async (page: Page, name: string) => { if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`), fullPage: true, animations: 'disabled' }) }

async function open(page: Page, who: Who, rows: Fund[] = FULL) {
  let funds = who === 'keeper' ? rows.filter(f => f.uuid === 'f2') : [...rows]
  const writes: { method: string; path: string; body: string }[] = [], gets: string[] = []
  const show = (f: Fund) => ({ ...f, can_edit: who === 'boss', photo: '', photo_url: null, updated_at: '2026-12-24T03:00:00Z', updated_by_name: 'Sếp duyệt', budget: 0, period: '', source: '', teams: [], max_spend: 0 })
  await page.route('**/api/**', async route => {
    const req = route.request(), p = new URL(req.url()).pathname, body = req.postData() ?? ''
    if (req.method() !== 'GET') {
      writes.push({ method: req.method(), path: p, body })
      const uuid = p.slice(API.length).split('/')[0]
      if (p === API) funds.push({ ...fund(`n${funds.length}`, field(body, 'name')!, 0, field(body, 'role') ?? ''), note: field(body, 'note') ?? '' })
      else if (req.method() === 'DELETE') funds = funds.filter(f => f.uuid !== uuid)
      else if (req.method() === 'PATCH') funds = funds.map(f => f.uuid === uuid ? { ...f, name: field(body, 'name')!, status: field(body, 'status')! } : f)
      return route.fulfill({ json: {} })
    }
    gets.push(p)
    if (p === '/api/v1/auth/session/') return route.fulfill({ json: { authenticated: true, username: who, display_name: 'Demo', employee_code: 'DEMO00', employee_uuid: 'me', capabilities: [] } })
    if (p === '/api/v1/approvals/form-options/') return route.fulfill({ json: { creatable: ['buy_material'], limits: {}, signer_options: [], resource_types: [], route: [], routes: {}, missing: [], missing_by_kind: {}, missing_steps_by_kind: {}, stand_in_people: [],
      categories: [], payable: [], pending_lock: 0, me: { uuid: 'me', code: 'DEMO00', name: 'Demo' }, teams: [], team_uuid: null, team_name: null, stock_connected: false, can_view_archive: false, can_manage_settings: false, can_delegate: false, todo_count: 0, sees_others: false,
      can_view_funds: who !== 'staff', sees_all_funds: who === 'boss' || who === 'hr' } })
    if (p === '/api/v1/approvals/requests/') return route.fulfill({ json: { count: 0, next: null, results: [] } })
    if (p === API) return route.fulfill({ json: funds.map(show) })
    if (p === `${API}options/`) return route.fulfill({ json: { people: keepers, teams: [], can_edit: who === 'boss' } })
    if (p === `${API}f2/entries/`) return route.fulfill({ json: { next: null, entries: [
      { id: 3, created_at: '2026-12-24T08:12:00Z', delta: -150000, balance_after: 350000, kind: 'request_out', kind_label: 'Chi yêu cầu', note: 'YC-0131 · Nguyên liệu', actor_name: 'Demo Giữ Quỹ Một', request_code: 'YC-0131', evidence_url: null },
      { id: 2, created_at: '2026-12-24T03:12:00Z', delta: 50000, balance_after: 500000, kind: 'adjust', kind_label: 'Điều chỉnh', note: 'Lệch đối soát', actor_name: 'Sếp duyệt', request_code: null, evidence_url: `${API}f2/entries/2/evidence/` },
      { id: 1, created_at: '2026-12-23T03:12:00Z', delta: 450000, balance_after: 450000, kind: 'transfer_in', kind_label: 'Nhận chuyển', note: 'Phân bổ tuần', actor_name: 'Sếp duyệt', request_code: null, evidence_url: null }] } })
    return route.fulfill({ status: 403, json: { detail: 'No fixture' } })
  })
  await page.goto('/')
  if ((page.viewportSize()?.width ?? 1280) < 768) await page.getByRole('button', { name: /menu/i }).first().click()
  await page.getByRole('button', { name: 'Yêu cầu', exact: true }).click()
  await expect(page.getByRole('tab', { name: 'Cần tôi xử lý' })).toBeVisible()
  if (who !== 'staff') { await page.getByRole('tab', { name: 'Quỹ', exact: true }).click(); await expect(page.getByRole('heading', { name: 'Quỹ', exact: true })).toBeVisible() }
  return { writes, gets }
}
const tile = (page: Page, name: string) => page.locator('.request-fund').filter({ hasText: name })
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('.request-funds, .request-fund, dialog[open]')].every(el => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth))

test('Sếp duyệt: cây quỹ đủ gốc và quỹ con, sổ, chuyển tiền, điều chỉnh, sửa, xoá đều gọi API của Yêu cầu', async ({ page }) => {
  const { writes, gets } = await open(page, 'boss')
  await expect(page.locator('.request-fund')).toHaveCount(5)
  await expect(page.getByRole('list', { name: 'Quỹ con' }).getByRole('listitem')).toHaveCount(5) // four funds and "Thêm quỹ con"
  await expect(page.getByRole('list', { name: 'Quỹ con' }).getByText('Quỹ gốc')).toHaveCount(0)
  await expect(tile(page, 'Quỹ gốc').getByText('-1.200.000đ')).toHaveClass(/text-danger/)
  await expect(tile(page, 'Quỹ nguyên liệu')).toContainText('Mua nguyên liệu')
  await expect(tile(page, 'Quỹ nguyên liệu')).toContainText('Người giữ: Demo Giữ Quỹ Một')
  await expect(tile(page, 'Quỹ dự phòng').getByText('Tạm dừng')).toBeVisible()
  await expect(page.getByText('Chưa có', { exact: true })).toHaveCount(0)
  // A fund with a role cannot be deleted.
  await expect(page.getByRole('button', { name: /^Xóa / })).toHaveCount(2)

  await page.getByRole('button', { name: 'Sổ thu chi Quỹ nguyên liệu' }).click()
  const book = page.getByRole('dialog', { name: 'Sổ thu chi · Quỹ nguyên liệu' })
  await expect(book.getByText('YC-0131 · Nguyên liệu')).toBeVisible(); await expect(book.getByText('Chi hằng tuần')).toBeVisible()
  await expect(book.getByRole('link', { name: 'Chứng từ' })).toHaveAttribute('href', `${API}f2/entries/2/evidence/`)
  await book.getByRole('button', { name: 'Đóng' }).click()

  await page.getByRole('button', { name: 'Chuyển tiền' }).click()
  const move = page.getByRole('dialog', { name: 'Chuyển tiền' })
  await move.getByRole('combobox', { name: /Từ quỹ/ }).click(); await page.getByRole('option', { name: /Hành chính nhân sự/ }).click()
  await move.getByRole('combobox', { name: /Sang quỹ/ }).click(); await page.getByRole('option', { name: /Quỹ nguyên liệu/ }).click()
  await move.getByLabel('Số tiền').fill('500000'); await move.getByLabel('Ghi chú').fill('Phân bổ')
  await move.getByRole('button', { name: 'Chuyển', exact: true }).click(); await expect(move).toHaveCount(0)

  await tile(page, 'Quỹ sự kiện').getByRole('button', { name: 'Điều chỉnh' }).click()
  const adjust = page.getByRole('dialog', { name: 'Điều chỉnh · Quỹ sự kiện' })
  await adjust.getByLabel('Số tiền').fill('10000'); await adjust.getByLabel('Lý do').fill('Đếm lại'); await adjust.locator('input[type=file]').setInputFiles({ name: 'phieu.png', mimeType: 'image/png', buffer: PNG })
  await adjust.getByRole('button', { name: 'Lưu điều chỉnh' }).click(); await expect(adjust).toHaveCount(0)

  await page.getByRole('button', { name: 'Sửa Quỹ nguyên liệu' }).click()
  const form = page.getByRole('dialog', { name: 'Sửa quỹ' })
  await expect(form.getByLabel('Ghi chú')).toHaveValue('Chi hằng tuần'); await expect(form.getByText(/Ảnh|Ngân sách|loại chi/)).toHaveCount(0)
  await form.getByRole('tab', { name: 'Tạm dừng' }).click(); await form.getByRole('button', { name: 'Lưu', exact: true }).click(); await expect(form).toHaveCount(0)
  await expect(tile(page, 'Quỹ nguyên liệu').getByText('Tạm dừng')).toBeVisible()

  await page.getByRole('button', { name: 'Xóa Quỹ dự phòng' }).click()
  await page.getByRole('button', { name: 'Xóa', exact: true }).click(); await expect(tile(page, 'Quỹ dự phòng')).toHaveCount(0)

  expect(writes.map(w => [w.method, w.path])).toEqual([['POST', `${API}transfer/`], ['POST', `${API}f4/adjust/`], ['PATCH', `${API}f2/`], ['DELETE', `${API}f5/`]])
  expect(JSON.parse(writes[0].body)).toEqual({ from_uuid: 'f3', to_uuid: 'f2', amount: 500000, note: 'Phân bổ' })
  expect(['note', 'updated_at', 'status', 'keeper_uuid', 'role', 'photo'].map(k => field(writes[2].body, k))).toEqual(['Chi hằng tuần', '2026-12-24T03:00:00Z', 'paused', 'k1', undefined, undefined])
  expect(gets.filter(p => p.startsWith('/api/v1/rewards/funds'))).toEqual([])
})

test('Chưa có quỹ: ba ô vẫn hiện, Tạo tự gán vai trò, Thêm quỹ con thì không', async ({ page }) => {
  const { writes } = await open(page, 'boss', [])
  await expect(page.locator('.request-fund')).toHaveText([/Quỹ gốc.*Chưa có/, /Mua nguyên liệu.*Chưa có/, /Hành chính nhân sự.*Chưa có/])
  await shoot(page, 'cay-quy-chua-co-1280')
  const make = async (button: string, title: string, name?: string) => {
    await page.getByRole('button', { name: button }).click()
    const form = page.getByRole('dialog', { name: title }), save = form.getByRole('button', { name: 'Tạo quỹ' })
    if (name) await form.getByLabel('Tên quỹ').fill(name)
    await expect(save).toBeDisabled()
    await form.getByLabel('Người giữ quỹ').click(); await form.getByRole('option', { name: /Demo Giữ Quỹ Hai/ }).click()
    await save.click(); await expect(form).toHaveCount(0)
  }
  await make('Tạo Quỹ gốc', 'Tạo quỹ · Quỹ gốc'); await make('Tạo Mua nguyên liệu', 'Tạo quỹ · Mua nguyên liệu'); await make('Thêm quỹ con', 'Thêm quỹ con', 'Quỹ sự kiện')
  expect(writes.map(w => [w.path, field(w.body, 'name'), field(w.body, 'role'), field(w.body, 'keeper_uuid')])).toEqual([[API, 'Quỹ gốc', 'root', 'k2'], [API, 'Mua nguyên liệu', 'material', 'k2'], [API, 'Quỹ sự kiện', '', 'k2']])
  await expect(page.getByText('Chưa có', { exact: true })).toHaveCount(1)
})

test('HCNS chỉ xem, người giữ quỹ chỉ thấy quỹ mình, người khác không có tab Quỹ', async ({ page }) => {
  await open(page, 'hr', FULL.slice(1))
  await expect(page.locator('.request-fund').first()).toContainText('Chưa có')
  await expect(page.getByRole('button', { name: /^(Tạo Quỹ|Thêm quỹ con|Chuyển tiền|Điều chỉnh|Sửa |Xóa )/ })).toHaveCount(0)
  await expect(page.getByText('Bạn chỉ xem. Thay đổi quỹ là việc của Sếp duyệt.')).toBeVisible()
  await page.unrouteAll()
  const { gets } = await open(page, 'keeper')
  await expect(page.locator('.request-fund')).toHaveCount(1); await expect(page.getByText('Chưa có', { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Sổ thu chi Quỹ nguyên liệu' }).click(); await expect(page.getByRole('dialog').getByText('Lệch đối soát')).toBeVisible()
  expect(gets).not.toContain(`${API}options/`) // the server refuses it to a keeper
  await page.unrouteAll()
  await open(page, 'staff'); await expect(page.getByRole('tab', { name: 'Quỹ', exact: true })).toHaveCount(0)
})

test('F5 ở nguyên tab Quỹ; mất quyền xem thì về Cần tôi xử lý', async ({ page }) => {
  await open(page, 'boss'); await page.reload()
  await expect(page.getByRole('tab', { name: 'Quỹ', exact: true })).toHaveAttribute('aria-selected', 'true'); await expect(page.locator('.request-fund')).toHaveCount(5)
  await page.route('**/api/v1/approvals/form-options/', async route => route.fulfill({ json: { resource_types: [], route: [], routes: {}, missing: [], missing_by_kind: {}, missing_steps_by_kind: {}, categories: [], payable: [], pending_lock: 0, teams: [], todo_count: 0, me: {}, can_view_funds: false } }))
  await page.reload()
  await expect(page.getByRole('tab', { name: 'Cần tôi xử lý' })).toHaveAttribute('aria-selected', 'true'); await expect(page.getByRole('tab', { name: 'Quỹ', exact: true })).toHaveCount(0)
})

for (const width of [1280, 375]) {
  test(`Cây quỹ, sổ và form không kéo ngang ở ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 375 ? 812 : 900 })
    await open(page, 'boss')
    expect(await fits(page), 'tree').toBeTruthy(); await shoot(page, `cay-quy-${width}`)
    for (const [button, name] of [['Sổ thu chi Quỹ nguyên liệu', 'so-quy'], ['Thêm quỹ con', 'form-quy'], ['Chuyển tiền', 'chuyen-tien']]) {
      await page.getByRole('button', { name: button, exact: true }).click(); await expect(page.getByRole('dialog')).toBeVisible()
      await expect(page.getByRole('dialog').getByText('Đang tải')).toHaveCount(0)
      expect(await fits(page), name).toBeTruthy()
      if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `${name}-${width}.png`), animations: 'disabled' })
      await page.getByRole('dialog').getByRole('button', { name: 'Đóng' }).click()
    }
    await page.unrouteAll(); await open(page, 'keeper'); await shoot(page, `nguoi-giu-quy-${width}`)
    expect(await fits(page), 'keeper').toBeTruthy()
  })
}
