import { expect, test, type Page } from '@playwright/test'
// 26/12/2026: complete profile + own tick + HCNS approval, once, before the app opens.
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
type Row = Record<string, unknown> & { uuid: string; state: string }
const person = (n: number, state: string, more = {}): Row => ({ uuid: `u${n}`, employee_code: `DEMO00${n}`, display_name: `Demo ${n}`, team_name: 'EDU', state, missing: state === 'filling' ? ['bank_qr'] : [], date_of_birth: '1998-05-20', phone: '0900000001', email: 'a@example.com', address: 'Hà Nội', bank_name: 'ACB', bank_account: '12345678', bank_qr_url: null, confirmed_at: '2026-12-26T01:00:00Z', approved_at: null, approved_by: '', return_note: '', ...more })

async function mock(page: Page, s: { ready: boolean; hr?: boolean; me: Record<string, unknown>; rows?: Row[]; sent?: unknown[]; decided?: unknown[] }) {
  await page.context().route('**/api/**', async route => {
    const p = new URL(route.request().url()).pathname, method = route.request().method(), json = (body: unknown, status = 200) => route.fulfill({ status, json: body })
    if (p.endsWith('/auth/session/')) return json({ authenticated: true, auth_method: 'native', username: 'me', employee_uuid: 'me', employee_code: 'DEMO001', display_name: 'Demo Một', rank: 'staff', capabilities: [], product_entitlements: ['mrerp'], profile_confirmed: true, profile_ready: s.ready, approves_profiles: !!s.hr })
    if (p.endsWith('/employees/me/bank-qr/')) { s.me = { ...s.me, bank_qr_url: `data:image/png;base64,${png.toString('base64')}` }; return json(s.me) }
    if (p.endsWith('/employees/me/confirm/')) { const body = route.request().postDataJSON(); s.sent?.push(body); s.me = { ...s.me, ...body, profile_confirmed_at: '2026-12-26T01:00:00Z', profile_return_note: '' }; return json(s.me) }
    if (p.endsWith('/employees/me/')) return json(s.me)
    if (p.includes('/profile-approvals/')) {
      if (method === 'POST') {
        const body = route.request().postDataJSON(), back = /approvals\/(\w+)\/return/.exec(p); s.decided?.push(back ? { back: back[1], ...body } : body)
        s.rows = s.rows!.map(row => back ? row.uuid === back[1] ? { ...row, state: 'filling', return_note: body.note } : row : body.uuids.includes(row.uuid) ? { ...row, state: 'approved', approved_by: 'HCNS' } : row)
      }
      return json(s.rows)
    }
    if (p === '/api/v1/feed/highlights/') return json({ birthdays: [], newcomers: [] })
    if (p === '/api/v1/feed/audience-options/') return json({ employees: [], teams: [] })
    if (p.includes('/avatars/')) return json({ photos: [], removed_reason: '' })
    if (p.includes('/chat/')) return json([])
    return json({ count: 0, next: null, previous: null, results: [] })
  })
}
const blank = { uuid: 'me', employee_code: 'DEMO001', display_name: 'Demo Một', rank: 'staff', version: 3, date_of_birth: '1998-05-20', phone: '0900000001', email: '', address: 'Hà Nội', bank_name: 'ACB', bank_account: '12345678', bank_qr_url: null, profile_confirmed_at: '2026-12-18T01:00:00Z', profile_return_note: '', profile_approvers: ['Thu Hà', 'Mai Chi'] }

for (const [name, size] of [['máy tính', { width: 1280, height: 800 }], ['điện thoại', { width: 390, height: 844 }]] as const)
  test(`${name}: thiếu thì không gửi được, gửi xong chờ HCNS, được duyệt thì app mở`, async ({ page }) => {
    await page.setViewportSize(size)
    const s = { ready: false, me: { ...blank } as Record<string, unknown>, sent: [] as unknown[] }
    await mock(page, s); await page.goto('/')
    await expect(page.getByRole('heading', { name: 'Hoàn tất hồ sơ để dùng app' })).toBeVisible()
    await expect(page.getByRole('navigation')).toHaveCount(0)
    await expect(page.getByLabel('HCNS duyệt')).toBeDisabled()
    const send = page.getByRole('button', { name: 'Gửi HCNS duyệt' })
    await page.getByLabel('Tôi đã kiểm tra').check(); await send.click()
    await expect(page.getByText('Còn thiếu 2 mục.')).toBeVisible(); expect(s.sent).toHaveLength(0)
    await page.getByLabel(/^Email/).fill('an@example.com'); await page.getByLabel('Tải ảnh mã QR').setInputFiles({ name: 'qr.png', mimeType: 'image/png', buffer: png })
    await expect(page.getByAltText('Mã QR ngân hàng')).toBeVisible()
    await expect(page.getByLabel(/^Email/)).toHaveValue('an@example.com') // the picture did not wipe what was typed
    await page.getByLabel('Tôi đã kiểm tra').uncheck(); await send.click()
    await expect(page.getByText('Bạn chưa tích ô xác nhận.')).toBeVisible(); expect(s.sent).toHaveLength(0)
    await page.getByLabel('Tôi đã kiểm tra').check(); await send.click()
    await expect(page.getByRole('heading', { name: 'Chờ HCNS duyệt hồ sơ' })).toBeVisible()
    await expect(page.getByText('Đang chờ Thu Hà hoặc Mai Chi')).toBeVisible()
    expect(s.sent).toEqual([expect.objectContaining({ email: 'an@example.com', expected_version: 3 })])
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
    s.ready = true
    await page.getByRole('button', { name: 'Kiểm tra lại' }).click()
    await expect(page.getByRole('navigation').first()).toBeVisible()
  })

test('HCNS trả lại thì thấy lý do; app cũng tự mở khi được duyệt', async ({ page }) => {
  await page.clock.install()
  const s = { ready: false, me: { ...blank, email: 'a@example.com', bank_qr_url: '/x.png' } as Record<string, unknown> }
  await mock(page, s); await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Chờ HCNS duyệt hồ sơ' })).toBeVisible() // ticked before and complete
  s.me = { ...s.me, profile_confirmed_at: null, profile_return_note: 'Ảnh QR bị mờ' }
  await page.clock.runFor(21000)
  await expect(page.getByText('HCNS trả lại: Ảnh QR bị mờ')).toBeVisible()
  await page.getByLabel('Tôi đã kiểm tra').check(); await page.getByRole('button', { name: 'Gửi HCNS duyệt' }).click()
  await expect(page.getByRole('heading', { name: 'Chờ HCNS duyệt hồ sơ' })).toBeVisible()
  s.ready = true; await page.clock.runFor(21000)
  await expect(page.getByRole('navigation').first()).toBeVisible()
})

test('HCNS duyệt từng người, trả lại có lý do, duyệt cả loạt; người khác không có tab này', async ({ page }) => {
  const s = { ready: true, hr: true, me: blank, rows: [person(1, 'waiting'), person(2, 'waiting'), person(3, 'waiting'), person(4, 'waiting'), person(5, 'filling')], decided: [] as unknown[] }
  await mock(page, s); await page.goto('/?workspace=people')
  const tab = page.getByRole('tab', { name: /Duyệt hồ sơ/ })
  await expect(tab).toHaveText('Duyệt hồ sơ (4)'); await tab.click()
  const row = (n: number) => page.locator('li', { hasText: `Demo ${n}` })
  await row(1).getByRole('button', { name: 'Duyệt', exact: true }).click(); await expect(tab).toHaveText('Duyệt hồ sơ (3)')
  await row(2).getByRole('button', { name: 'Trả lại' }).click(); await expect(page.getByRole('button', { name: 'Gửi trả lại' })).toBeDisabled()
  await page.getByLabel('Cần sửa gì').fill('Sai số tài khoản'); await page.getByRole('button', { name: 'Gửi trả lại' }).click(); await expect(tab).toHaveText('Duyệt hồ sơ (2)')
  await page.getByRole('button', { name: 'Duyệt cả 2 hồ sơ' }).click(); await expect(page.getByText('Không còn hồ sơ chờ duyệt')).toBeVisible()
  expect(s.decided).toEqual([{ uuids: ['u1'] }, { back: 'u2', note: 'Sai số tài khoản' }, { uuids: ['u3', 'u4'] }])
  await page.getByRole('button', { name: /^Chưa gửi/ }).click(); await expect(row(2)).toContainText('Đã trả lại'); await expect(row(5)).toContainText('Thiếu 1 mục')
  s.hr = false; await page.goto('/?workspace=people')
  await expect(page.getByRole('tab', { name: 'Danh bạ' })).toBeVisible(); await expect(tab).toHaveCount(0)
})
