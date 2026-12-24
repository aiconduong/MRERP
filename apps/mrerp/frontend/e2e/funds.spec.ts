import { expect, test, type Page } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { pickOption } from './helpers/dropdown'

// ADR-0202 Quỹ tab with a mocked API: only Sếp duyệt (can_edit) changes funds, and a balance moves by Chuyển or Điều chỉnh.
const shots = path.resolve(process.cwd(), '.impeccable/review')
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
const keeper = { uuid: 'k1', employee_code: 'DEMO01', display_name: 'Người giữ quỹ', team_name: 'BackOffice' }
type Options = { edit: boolean; manage?: boolean; empty?: boolean; refuse?: string }

const fund = (uuid: string, name: string, amount: number, role: string, can_edit: boolean, status = 'active') => ({ uuid, name, amount, role, can_edit, status, note: '', photo: 'gift', photo_url: null,
  updated_at: '2026-12-24T03:00:00Z', updated_by_name: 'Sếp duyệt', keeper, budget: 0, period: 'month', source: 'company', teams: [], max_spend: 0 })

async function open(page: Page, { edit, manage = true, empty = false, refuse }: Options) {
  const writes: { method: string; path: string; body: string }[] = [], gets: string[] = []
  let refusal = refuse
  const rows = empty ? [] : [fund('f1', 'Quỹ gốc', -1200000, 'root', edit), fund('f2', 'Quỹ nguyên liệu', 350000, 'material', edit), fund('f3', 'Quỹ hành chính', 2400000, 'admin', edit),
    fund('f4', 'Quỹ trà sữa', 860000, '', edit), fund('f5', 'Quỹ cũ', 0, '', edit, 'paused')]
  await page.route('**/api/**', async route => {
    const req = route.request(), p = new URL(req.url()).pathname
    if (req.method() !== 'GET') {
      writes.push({ method: req.method(), path: p, body: req.postData() ?? '' })
      if (refusal) { const detail = refusal; refusal = undefined; return route.fulfill({ status: 400, json: { detail } }) }
      return route.fulfill({ json: {} })
    }
    gets.push(p)
    if (p === '/api/v1/auth/session/') return route.fulfill({ json: { authenticated: true, username: 'demo', display_name: 'Demo', employee_code: 'DEMO00', employee_uuid: 'me', capabilities: ['rewards_domain.view_rewards'] } })
    if (p === '/api/v1/rewards/wallet/') return route.fulfill({ json: { wallet: { balance: 100, held: 0, vnd: 100000, monthly: 50, opening: 100, next_on: '2027-01-01', given_this_month: 0 }, receive: { balance: 100, held: 0, vnd: 100000 },
      give: { month: '2026-12', monthly: 50, used: 0, remaining: 50 }, max_per_gift: 5, vnd_per_star: 1000, can_pay: false, sees_payments: false, sees_funds: true, manages_funds: manage, sent: [], received: [] } })
    if (p === '/api/v1/rewards/star-settings/') return route.fulfill({ json: { monthly_give: 50, max_per_gift: 5, vnd_per_star: 1000, opening_stars: 100 } })
    if (p === '/api/v1/rewards/redemptions/') return route.fulfill({ json: { count: 0, next: null, previous: null, results: [] } })
    if (['/api/v1/rewards/gifts/', '/api/v1/rewards/give-audience/'].includes(p)) return route.fulfill({ json: [] })
    if (p === '/api/v1/rewards/funds/') return route.fulfill({ json: rows })
    if (p === '/api/v1/rewards/funds/options/') return route.fulfill({ json: { people: [keeper], teams: [], can_edit: edit } })
    if (p === '/api/v1/rewards/funds/f2/entries/') return route.fulfill({ json: { next: null, entries: [
      { id: 2, created_at: '2026-12-24T03:12:00Z', delta: 50000, balance_after: 350000, kind: 'adjust', kind_label: 'Điều chỉnh', note: 'Lệch đối soát', actor_name: 'Sếp duyệt', request_code: null, evidence_url: '/api/v1/rewards/funds/f2/entries/2/evidence/' },
      { id: 1, created_at: '2026-12-23T03:12:00Z', delta: 300000, balance_after: 300000, kind: 'transfer_in', kind_label: 'Nhận chuyển', note: 'Phân bổ tuần', actor_name: 'Sếp duyệt', request_code: null, evidence_url: null }] } })
    return route.fulfill({ status: 403, json: { detail: 'No fixture' } })
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Đánh giá & Đổi thưởng', exact: true }).click()
  await page.getByRole('button', { name: 'Quỹ', exact: true }).or(page.getByRole('tab', { name: 'Quỹ', exact: true })).first().click()
  await expect(page.getByRole('heading', { name: 'Quỹ', exact: true })).toBeVisible()
  return { writes, gets }
}
const card = (page: Page, name: string) => page.locator('.fund-card').filter({ has: page.getByRole('heading', { name, exact: true }) })
const field = (body: string, name: string) => body.match(new RegExp(`name="${name}"\\r\\n\\r\\n([^\\r]*)`))?.[1]
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('.rewards-store > *')].every(el => el.getBoundingClientRect().right <= innerWidth - 8) && [...document.querySelectorAll('dialog[open], .fund-card')].every(el => el.scrollWidth <= el.clientWidth))

test('Sếp duyệt: đủ nút, nhãn vai trò, chuyển tiền gửi đúng dữ liệu', async ({ page }) => {
  const { writes, gets } = await open(page, { edit: true, refuse: 'Quỹ không đủ số dư.' })
  await expect(card(page, 'Quỹ gốc').getByText('-1.200.000đ')).toHaveClass(/text-danger/)
  await expect(card(page, 'Quỹ nguyên liệu').getByText('Nguyên liệu', { exact: true })).toBeVisible()
  await expect(card(page, 'Quỹ hành chính').getByText('Hành chính', { exact: true })).toBeVisible()
  await expect(card(page, 'Quỹ trà sữa').getByText('Không gắn loại chi')).toBeVisible()
  for (const name of ['Sổ thu chi', 'Điều chỉnh', 'Sửa Quỹ nguyên liệu', 'Xóa Quỹ nguyên liệu']) await expect(card(page, 'Quỹ nguyên liệu').getByRole('button', { name })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Thêm quỹ' })).toBeVisible()

  await page.getByRole('button', { name: 'Chuyển tiền' }).click()
  const dialog = page.getByRole('dialog', { name: 'Chuyển tiền' }), from = dialog.getByRole('combobox', { name: /Từ quỹ/ }), to = dialog.getByRole('combobox', { name: /Sang quỹ/ })
  await from.click()
  await expect(page.getByRole('option')).toHaveText(['Chọn quỹ', 'Quỹ gốc · còn -1.200.000đ', 'Quỹ nguyên liệu · còn 350.000đ', 'Quỹ hành chính · còn 2.400.000đ', 'Quỹ trà sữa · còn 860.000đ'])  // not the paused one
  const go = dialog.getByRole('button', { name: 'Chuyển', exact: true })
  await page.getByRole('option', { name: 'Quỹ hành chính · còn 2.400.000đ', exact: true }).click()
  await to.click()
  await expect(page.getByRole('option', { name: /Quỹ hành chính/ })).toHaveCount(0)
  await page.getByRole('option', { name: 'Quỹ nguyên liệu · còn 350.000đ', exact: true }).click()
  await dialog.getByLabel('Số tiền').fill('500000')
  await expect(go).toBeDisabled()
  await dialog.getByLabel('Ghi chú').fill('Phân bổ tuần này')
  await expect(dialog.getByLabel('Ghi chú')).toHaveAttribute('maxlength', '300')
  await go.click()
  await expect(dialog.getByRole('alert')).toContainText('Quỹ không đủ số dư.')
  await expect(dialog.getByLabel('Số tiền')).toHaveValue('500.000')
  await expect(dialog.getByLabel('Ghi chú')).toHaveValue('Phân bổ tuần này')
  const loads = () => gets.filter(p => p === '/api/v1/rewards/funds/').length, before = loads()
  await go.click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByText('Đã chuyển tiền')).toBeVisible()
  await expect.poll(loads).toBe(before + 1)
  expect(writes).toHaveLength(2)
  expect(writes[1]).toMatchObject({ method: 'POST', path: '/api/v1/rewards/funds/transfer/' })
  expect(JSON.parse(writes[1].body)).toEqual({ from_uuid: 'f3', to_uuid: 'f2', amount: 500000, note: 'Phân bổ tuần này' })
})

test('Sếp duyệt: điều chỉnh giảm bớt bắt buộc lý do và chứng từ', async ({ page }) => {
  const { writes } = await open(page, { edit: true })
  await card(page, 'Quỹ nguyên liệu').getByRole('button', { name: 'Điều chỉnh' }).click()
  const dialog = page.getByRole('dialog', { name: 'Điều chỉnh · Quỹ nguyên liệu' }), save = dialog.getByRole('button', { name: 'Lưu điều chỉnh' }), file = dialog.locator('input[type=file]')
  await pickOption(page, dialog.getByRole('combobox', { name: 'Tăng hay giảm' }), 'Giảm bớt')
  await dialog.getByLabel('Số tiền').fill('50000')
  await dialog.getByLabel('Lý do').fill('Lệch đối soát')
  await expect(save).toBeDisabled()
  await file.setInputFiles({ name: 'ghi-chu.txt', mimeType: 'text/plain', buffer: Buffer.from('x') })
  await expect(dialog.getByRole('alert')).toContainText('Chỉ nhận ảnh PNG, JPG, WebP hoặc PDF.')
  await file.setInputFiles({ name: 'to.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(5 * 1024 * 1024 + 1) })
  await expect(dialog.getByRole('alert')).toContainText('Chứng từ tối đa 5 MB.')
  await expect(save).toBeDisabled()
  await file.setInputFiles({ name: 'doi-soat.png', mimeType: 'image/png', buffer: PNG })
  await expect(dialog.getByRole('alert')).toHaveCount(0)
  await save.click()
  await expect(page.getByText('Đã điều chỉnh quỹ')).toBeVisible()
  expect(writes[0].path).toBe('/api/v1/rewards/funds/f2/adjust/')
  expect([field(writes[0].body, 'delta'), field(writes[0].body, 'note')]).toEqual(['-50000', 'Lệch đối soát'])
  expect(writes[0].body).toContain('name="file"; filename="doi-soat.png"')
})

test('Form quỹ: không còn ô số dư, có loại chi', async ({ page }) => {
  const { writes } = await open(page, { edit: true })
  await page.getByRole('button', { name: 'Thêm quỹ' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText('Còn lại')).toHaveCount(0)
  await expect(dialog.getByText('Quỹ mới bắt đầu bằng 0.')).toBeVisible()
  const role = dialog.getByRole('combobox', { name: 'Dùng cho loại chi' })
  await role.click()
  await expect(page.getByRole('option')).toHaveText(['Không gắn', 'Quỹ gốc (thiết bị)', 'Nguyên liệu', 'Hành chính'])
  await page.keyboard.press('Escape')
  await dialog.getByLabel('Người giữ quỹ').click()
  await dialog.getByRole('option', { name: /Người giữ quỹ/ }).click()
  await pickOption(page, role, 'Hành chính')
  await dialog.getByRole('button', { name: 'Thêm quỹ' }).click()
  await expect(page.getByText('Đã thêm quỹ')).toBeVisible()
  await card(page, 'Quỹ nguyên liệu').getByRole('button', { name: 'Sửa Quỹ nguyên liệu' }).click()
  await expect(dialog.getByRole('combobox', { name: 'Dùng cho loại chi' })).toHaveText('Nguyên liệu')
  await expect(dialog.getByText('Còn lại')).toHaveCount(0)
  await expect(dialog.getByText('Quỹ mới bắt đầu bằng 0.')).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Lưu', exact: true }).click()
  await expect(page.getByText('Đã lưu quỹ')).toBeVisible()
  expect(writes.map(w => [w.method, field(w.body, 'role'), field(w.body, 'amount')])).toEqual([['POST', 'admin', undefined], ['PATCH', 'material', undefined]])
})

for (const manage of [true, false]) {
  test(`${manage ? 'Người chỉ xem' : 'Người giữ quỹ'}: chỉ có Sổ thu chi, mở được chứng từ`, async ({ page }) => {
    const { gets } = await open(page, { edit: false, manage })
    await expect(page.locator('.fund-card')).toHaveCount(5)
    await expect(page.locator('.fund-board').getByRole('button')).toHaveText(Array(5).fill('Sổ thu chi'))
    await expect(page.getByText('Bạn chỉ xem. Thay đổi quỹ là việc của Sếp duyệt.')).toBeVisible()
    await card(page, 'Quỹ nguyên liệu').getByRole('button', { name: 'Sổ thu chi' }).click()
    const link = page.getByRole('dialog').getByRole('link', { name: 'Chứng từ' })
    await expect(link).toHaveCount(1)
    await expect(link).toHaveAttribute('target', '_blank')
    await expect(link).toHaveAttribute('href', '/api/v1/rewards/funds/f2/entries/2/evidence/')
    expect(gets.includes('/api/v1/rewards/funds/options/')).toBe(manage)  // the server refuses it to a keeper
  })
}

test('Chưa có quỹ nào: chỉ Sếp duyệt thấy Thêm quỹ', async ({ page }) => {
  await open(page, { edit: true, empty: true })
  await expect(page.getByText('Chưa có quỹ nào')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Thêm quỹ' })).toBeVisible()
  await page.unrouteAll()
  await open(page, { edit: false, empty: true })
  await expect(page.getByText('Chưa có quỹ nào')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Thêm quỹ' })).toHaveCount(0)
})

test('Quỹ không tràn ngang ở 1280px và 375px', async ({ page }) => {
  fs.mkdirSync(shots, { recursive: true })
  await page.setViewportSize({ width: 1280, height: 900 })
  await open(page, { edit: true })
  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: width === 375 ? 812 : 900 })
    expect(await fits(page), `cards ${width}`).toBeTruthy()
    await page.screenshot({ path: path.join(shots, `funds-${width}.png`), fullPage: true })
    for (const [button, name] of [['Chuyển tiền', 'transfer'], ['Điều chỉnh', 'adjust'], ['Thêm quỹ', 'form']]) {
      await page.getByRole('button', { name: button }).first().click()
      expect(await fits(page), `${name} ${width}`).toBeTruthy()
      await page.screenshot({ path: path.join(shots, `funds-${name}-${width}.png`) })
      await page.getByRole('dialog').getByRole('button', { name: 'Đóng' }).click()
    }
  }
})
