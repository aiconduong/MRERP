import { deflateSync } from 'node:zlib'
import { expect, test, type Page } from '@playwright/test'

// ADR-0179 (user 22/12/2026): a big photo opened from Bảng tin must fit the screen; "Đổi ảnh đại diện" keeps one size
// for every avatar and refuses photos nobody could recognise. The server is mocked.
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 })
function chunk(type: string, data: Buffer) {
  const body = Buffer.concat([Buffer.from(type), data])
  let crc = 0xffffffff
  for (const byte of body) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8)
  const out = Buffer.alloc(body.length + 8)
  out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE((crc ^ 0xffffffff) >>> 0, body.length + 4)
  return out
}
/** A grey PNG drawn by `shade(x, y)`. */
function png(width: number, height: number, shade: (x: number, y: number) => number) {
  const rows = Buffer.alloc((width + 1) * height)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) rows[y * (width + 1) + 1 + x] = shade(x, y)
  const head = Buffer.alloc(13)
  head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head[8] = 8
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))])
}
const checks = (x: number, y: number) => ((x >> 4) + (y >> 4)) % 2 ? 210 : 60
const wide = png(3000, 2000, checks), tall = png(1200, 3600, checks)

const summary = { counts: { like: 0, love: 0, celebrate: 0, support: 0, insightful: 0 }, mine: null }
const me = { uuid: 'me', employee_code: 'MRE009', display_name: 'Lê Minh An', employment_status: 'official', employment_status_label: 'Chính thức', rank: 'staff', version: 1, profile_confirmed_at: '2026-12-18T00:00:00Z', job_title_options: [], phone: '', email: '', bank_name: '', bank_account: '', bank_qr_url: null }

async function mock(page: Page, state: { photo: Buffer | null; removed: string }) {
  await page.context().route('**/api/**', async (route) => {
    const p = new URL(route.request().url()).pathname, method = route.request().method()
    if (p.endsWith('/auth/session/')) return route.fulfill({ json: { authenticated: true, username: 'an', employee_uuid: 'me', employee_code: 'MRE009', display_name: 'Lê Minh An', rank: 'staff', profile_confirmed: true, capabilities: ['feed_domain.view_post', 'feed_domain.add_post'] } })
    if (p === '/api/v1/feed/posts/') return route.fulfill({ json: { count: 1, next: null, previous: null, results: [{ uuid: 'p1', author: 'me', author_name: 'Lê Minh An', author_code: 'MRE009', content: 'Ảnh công ty', company_scope: true, audience_employees: [], audience_employee_names: [], audience_teams: [], audience_team_names: [], is_official: false, shared_post: null, comments: [], reaction_summary: summary, deleted_at: null, created_at: new Date().toISOString(),
      attachments: [['wide', 'rong.png'], ['tall', 'doc.png']].map(([uuid, original_name]) => ({ uuid, original_name, content_type: 'image/png', size: 1, download_url: `/api/v1/feed/attachments/${uuid}/download/` })) }] } })
    if (p.startsWith('/api/v1/feed/attachments/')) return route.fulfill({ contentType: 'image/png', body: p.includes('wide') ? wide : tall })
    if (p === '/api/v1/feed/highlights/') return route.fulfill({ json: { birthdays: [], newcomers: [] } })
    if (p === '/api/v1/feed/audience-options/') return route.fulfill({ json: { employees: [], teams: [] } })
    if (p === '/api/v1/people/employees/me/') return route.fulfill({ json: me })
    if (p === '/api/v1/people/avatars/') return route.fulfill({ json: { photos: state.photo ? [{ uuid: 'me', code: 'MRE009', url: '/api/v1/people/employees/me-photo/avatar/?v=1' }] : [], removed_reason: state.removed } })
    if (p === '/api/v1/people/employees/me/avatar/') {
      if (method === 'DELETE') { state.photo = null; return route.fulfill({ status: 204, body: '' }) }
      const body = route.request().postDataBuffer()!
      state.photo = body.subarray(body.indexOf(Buffer.from([0xff, 0xd8, 0xff])), body.lastIndexOf(Buffer.from('\r\n--')))
      state.removed = ''
      return route.fulfill({ json: { url: 'x' } })
    }
    if (p === '/api/v1/people/employees/me-photo/avatar/') return route.fulfill({ contentType: 'image/jpeg', body: state.photo! })
    return route.fulfill({ json: { count: 0, next: null, previous: null, results: [] } })
  })
}

for (const [name, width, height] of [['máy tính', 1600, 765], ['điện thoại', 390, 844]] as const) test(`Bảng tin: ảnh to và ảnh dọc hiện trọn trong màn hình (${name})`, async ({ page }) => {
  await page.setViewportSize({ width, height })
  await mock(page, { photo: null, removed: '' })
  await page.goto('/')
  await page.getByRole('button', { name: 'Xem ảnh rong.png' }).click()
  for (const [file, ratio] of [['rong.png', 1.5], ['doc.png', 1 / 3]] as const) {
    const photo = page.getByRole('dialog').getByRole('img', { name: file })
    await expect.poll(() => photo.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true)
    const box = (await photo.boundingBox())!
    expect(box.x).toBeGreaterThanOrEqual(0); expect(box.y).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(width); expect(box.y + box.height).toBeLessThanOrEqual(height)
    expect(box.width / box.height).toBeCloseTo(ratio, 1)
    await page.screenshot({ path: `test-results/viewer-${width}-${file}` })
    await page.keyboard.press('ArrowRight')
  }
})

test('đổi ảnh đại diện: chặn ảnh sai quy định, cắt về 400 × 400, hiện khắp nơi, gỡ được', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 860 })
  const state = { photo: null as Buffer | null, removed: 'Không rõ mặt' }
  await mock(page, state)
  await page.goto('/?workspace=profile')
  await expect(page.getByText('HCNS đã gỡ ảnh đại diện của bạn: Không rõ mặt')).toBeVisible()
  await page.getByRole('button', { name: 'Đổi ảnh đại diện' }).click()
  const box = page.getByRole('dialog', { name: 'Đổi ảnh đại diện' })
  const input = box.getByLabel('Chọn ảnh đại diện')
  const pick = (buffer: Buffer, mimeType = 'image/png') => input.setInputFiles({ name: 'a.png', mimeType, buffer })
  await expect(box.getByText('thấy rõ mặt')).toBeVisible()
  await pick(png(300, 900, checks)); await expect(box.getByRole('alert')).toContainText('quá nhỏ')
  await pick(Buffer.from('GIF89a'), 'image/gif'); await expect(box.getByRole('alert')).toContainText('Chỉ nhận ảnh JPG, PNG hoặc WebP')
  await pick(Buffer.alloc(10 * 1024 * 1024 + 1)); await expect(box.getByRole('alert')).toContainText('tối đa 10 MB')
  await pick(Buffer.from('hỏng')); await expect(box.getByRole('alert')).toContainText('Không mở được ảnh')
  await pick(png(600, 600, () => 128)); await expect(box.getByRole('status')).toContainText('một màu')
  await expect(box.getByRole('button', { name: 'Lưu ảnh' })).toBeDisabled()
  await pick(png(600, 600, () => 5)); await expect(box.getByRole('status')).toContainText('quá tối')
  await pick(png(800, 800, (x) => 60 + x / 8)); await expect(box.getByRole('status')).toContainText('hơi mờ')
  await expect(box.getByRole('button', { name: 'Lưu ảnh' })).toBeEnabled()

  await pick(wide); await expect(box.getByRole('status')).toHaveText('Ảnh rõ.')
  await box.getByLabel('Phóng to').fill('2')
  const frame = (await box.getByRole('group').boundingBox())!
  await page.mouse.move(frame.x + 130, frame.y + 130); await page.mouse.down(); await page.mouse.move(frame.x - 900, frame.y + 60); await page.mouse.up()
  await expect(box.getByRole('status')).toHaveText('Ảnh rõ.')
  await page.screenshot({ path: 'test-results/avatar-editor.png' })
  await box.getByRole('button', { name: 'Lưu ảnh' }).click()
  await expect(page.getByText('Đã đổi ảnh đại diện.')).toBeVisible()
  await expect(page.getByText('HCNS đã gỡ ảnh')).toHaveCount(0)
  expect(await page.evaluate(async () => { const i = new Image(); i.src = '/api/v1/people/employees/me-photo/avatar/?v=1'; await i.decode(); return [i.naturalWidth, i.naturalHeight] })).toEqual([400, 400])
  await expect(page.locator('.product-user .avatar img')).toBeVisible()
  await page.screenshot({ path: 'test-results/avatar-profile.png' })
  await page.goto('/')
  await expect(page.getByRole('article').locator('img[src*="/avatar/"]').first()).toBeVisible()

  await page.goto('/?workspace=profile')
  await page.getByRole('button', { name: 'Đổi ảnh đại diện' }).click()
  await box.getByRole('button', { name: 'Gỡ ảnh' }).click()
  await expect(page.getByText('Đã gỡ ảnh đại diện.')).toBeVisible()
  await expect(page.locator('.product-user .avatar img')).toHaveCount(0)
})

test('đổi ảnh đại diện vừa màn hình điện thoại', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 })
  await mock(page, { photo: null, removed: '' })
  await page.goto('/?workspace=profile')
  await page.getByRole('button', { name: 'Đổi ảnh đại diện' }).click()
  const box = page.getByRole('dialog', { name: 'Đổi ảnh đại diện' })
  await box.getByLabel('Chọn ảnh đại diện').setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: tall })
  await expect(box.getByRole('button', { name: 'Lưu ảnh' })).toBeInViewport()
  await page.screenshot({ path: 'test-results/avatar-phone.png' })
})

test('HCNS gỡ ảnh đại diện của nhân sự phải ghi lý do', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 860 })
  const staff = { ...me, uuid: 'an', team: null, can_edit: true, can_view_career: false }
  const sent: unknown[] = []
  let photo = true
  await page.context().route('**/api/**', async (route) => {
    const p = new URL(route.request().url()).pathname
    if (p.endsWith('/auth/session/')) return route.fulfill({ json: { authenticated: true, username: 'hr', employee_uuid: 'hr', employee_code: 'MRE002', display_name: 'Phòng nhân sự', rank: 'staff', profile_confirmed: true, capabilities: ['people_domain.view_employee', 'people_domain.view_company_directory', 'people_domain.view_hr_detail', 'people_domain.change_employee'] } })
    if (p === '/api/v1/people/avatars/') return route.fulfill({ json: { photos: photo ? [{ uuid: 'an', code: 'MRE009', url: '/api/v1/people/employees/an/avatar/?v=1' }] : [], removed_reason: '' } })
    if (p === '/api/v1/people/employees/an/avatar/') return route.fulfill({ contentType: 'image/png', body: png(400, 400, checks) })
    if (p === '/api/v1/people/employees/an/avatar/take-down/') { sent.push(route.request().postDataJSON()); photo = false; return route.fulfill({ status: 204, body: '' }) }
    if (p === '/api/v1/people/employees/an/') return route.fulfill({ json: staff })
    if (p === '/api/v1/people/employees/') return route.fulfill({ json: { count: 1, next: null, previous: null, results: [staff] } })
    return route.fulfill({ json: { count: 0, next: null, previous: null, results: [] } })
  })
  await page.goto('/?workspace=people')
  await page.getByText('Lê Minh An').first().click()
  const sheet = page.getByRole('dialog', { name: 'Hồ sơ nhân sự' })
  // The photo sits in the middle of its white circle.
  const gaps = await sheet.locator('header img').evaluate((img) => { const a = img.getBoundingClientRect(), b = img.parentElement!.getBoundingClientRect(); return [a.top - b.top, b.bottom - a.bottom, a.left - b.left, b.right - a.right].map(Math.round) })
  expect(gaps).toEqual([4, 4, 4, 4])
  await sheet.getByRole('button', { name: 'Gỡ ảnh đại diện' }).click()
  await expect(sheet.getByRole('button', { name: 'Gỡ ảnh', exact: true })).toBeDisabled()
  await sheet.getByLabel('Lý do gỡ ảnh').fill('Không rõ mặt')
  await page.screenshot({ path: 'test-results/avatar-takedown.png' })
  await sheet.getByRole('button', { name: 'Gỡ ảnh', exact: true }).click()
  await expect(sheet.getByText('Đã gỡ ảnh đại diện.')).toBeVisible()
  await expect(sheet.locator('header img')).toHaveCount(0)
  expect(sent).toEqual([{ reason: 'Không rõ mặt' }])
})
