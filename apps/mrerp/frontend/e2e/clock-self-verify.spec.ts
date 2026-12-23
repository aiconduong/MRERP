import { devices, expect, test, type Page } from '@playwright/test'

// ADR-0154 (22/12/2026): a phone whose browser lost its id, but whose owner has an approved key, proves itself without HR.
const { defaultBrowserType: _browser, ...iphone } = devices['iPhone 13']
test.use(iphone)

type Device = { status: string; can_recover?: boolean; has_passkey?: boolean; label?: string | null }

async function openClock(page: Page, device: Device, createError?: [string, string], wifi: Record<string, unknown> = {}) {
  const sent: Record<string, unknown>[] = []
  let current: Device = device
  await page.addInitScript((createError) => {
    const buf = new Uint8Array([1, 2, 3]).buffer
    const key = { id: 'k', rawId: buf, type: 'public-key', response: { clientDataJSON: buf, authenticatorData: buf, signature: buf, userHandle: null } }
    Object.defineProperty(navigator, 'credentials', { value: { get: async () => key, create: async () => { if (createError) throw new DOMException(createError[1], createError[0]); return key } } })
    ;(window as any).PublicKeyCredential ??= function () {}
    ;(window as any).PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable = async () => true // the phone has a screen lock (ADR-0180)
  }, createError)
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url())
    if (url.pathname === '/api/v1/auth/session/') return route.fulfill({ json: { authenticated: true, username: 'demo', display_name: 'Demo', employee_code: 'DEMO001', capabilities: [] } })
    if (url.pathname === '/api/v1/attendance-clock/status/') return route.fulfill({ json: {
      employee: { id: 'e1', name: 'Demo', code: 'DEMO001', work_mode: 'office' }, today: '2026-12-22', now_local: '2026-12-22 08:00:00', events: [],
      consent: { given: true, version: '1', text: '' },
      device: { label: null, method: 'ios', registered_at: null, passkey_at: null, has_passkey: false, reason: null, employee_has_approved: true, current_label: 'iPhone Safari', ...current },
      wifi: { required: true, configured: true, ok: true, verified: true, ip: '203.0.113.1', can_setup: false, ...wifi },
      next: 'in', checked_in: false, last_out: null, flag_text: {}, quick: false, selfie: false, can_review: false, can_view_team: false, exception: null,
    } })
    if (url.pathname === '/api/v1/attendance-clock/challenge/') return route.fulfill({ json: { nonce: 'n1', webauthn: { challenge: 'AQID', allowCredentials: [], rpId: '127.0.0.1' } } })
    if (url.pathname === '/api/v1/attendance-clock/device/passkey/options/') return route.fulfill({ json: { challenge: 'AQID', user: { id: 'AQID', name: 'd', displayName: 'd' }, rp: { id: '127.0.0.1', name: 'x' }, pubKeyCredParams: [] } })
    if (url.pathname === '/api/v1/attendance-clock/device/rekey/') {
      sent.push(route.request().postDataJSON()); current = { status: 'approved', has_passkey: true, label: 'iPhone Safari' }
      return route.fulfill({ json: { ok: true, action: 'recover' } })
    }
    return route.fulfill({ status: 403, json: { detail: 'No fixture' } })
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Mở menu' }).click()
  await page.getByRole('button', { name: 'Chấm công', exact: true }).click()
  return sent
}

const verify = (page: Page) => page.getByRole('button', { name: 'Xác minh bằng Face ID / Touch ID' })

for (const status of ['none', 'pending', 'replaced']) {
  test(`Máy đã có khoá, trạng thái ${status}: tự xác minh rồi chấm được`, async ({ page }) => {
    const sent = await openClock(page, { status, can_recover: true })
    await expect(verify(page)).toBeVisible()
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/xac-minh-${status}.png` })
    await verify(page).click()
    await expect(page.getByRole('button', { name: /Chấm vào/ })).toBeEnabled()
    expect(sent).toEqual([expect.objectContaining({ action: 'recover', nonce: 'n1' })])
  })
}

test('Máy chưa có khoá: chỉ có đường chờ HR duyệt', async ({ page }) => {
  await openClock(page, { status: 'none', can_recover: false })
  await expect(page.getByRole('button', { name: 'Đổi sang máy này' })).toBeVisible()
  await expect(verify(page)).toHaveCount(0)
})

test.describe('Android', () => {
  test.use({ userAgent: 'Mozilla/5.0 (Linux; Android 11; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36' })
  test('Máy không tạo được khoá: báo bằng tiếng Việt và cách xử lý', async ({ page }) => {
    await openClock(page, { status: 'approved', has_passkey: false }, ['NotSupportedError', 'Not implemented'])
    await page.getByRole('button', { name: 'Tạo khoá' }).click()
    await expect(page.getByRole('alert').filter({ hasText: 'Google Play Services' })).toBeVisible()
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/loi-khoa.png` })
  })
})

test('Menu trên điện thoại đóng sẵn và đóng lại sau khi chọn mục', async ({ page }) => {
  await openClock(page, { status: 'none' })
  await expect(page.locator('#erp-sidebar')).not.toBeInViewport()
})

// 22/12/2026: an iPhone with Face ID on was told "Máy chưa cài khoá màn hình" and had no button to go on.
test.describe('Trình duyệt trả lời không dùng được khoá', () => {
  const noKey = (page: Page) => page.addInitScript(() => { const c: any = (window as any).PublicKeyCredential ?? function () {}; Object.defineProperty(c, 'isUserVerifyingPlatformAuthenticatorAvailable', { get: () => async () => false, set: () => {} }); /* openClock may set its own answer */ (window as any).PublicKeyCredential = c })
  const zalo = { ios: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148', android: 'Mozilla/5.0 (Linux; Android 14; K; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/140.0.0.0 Mobile Safari/537.36 Zalo android/1' }

  test('Safari: không khẳng định máy chưa có khoá, vẫn bấm Tạo khoá được và thấy lỗi thật', async ({ page }) => {
    await noKey(page)
    await openClock(page, { status: 'approved', label: 'iPhone Safari' }, ['NotAllowedError', 'x'])
    await expect(page.getByText('Trình duyệt báo chưa dùng được khoá của máy')).toBeVisible()
    await expect(page.getByText('Máy chưa cài khoá màn hình')).toHaveCount(0)
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/khoa-safari.png` })
    await page.waitForTimeout(500)
    await page.getByRole('button', { name: 'Tạo khoá' }).click()
    await expect(page.getByText(/Bạn đã huỷ hoặc mở khoá không thành công/)).toBeVisible()
  })

  for (const [os, browser] of [['ios', 'Safari'], ['android', 'Chrome']] as const) test.describe(os, () => {
    test.use({ userAgent: zalo[os] })
    for (const status of ['none', 'approved']) test(`Mở trong app khác, máy ${status}: chỉ sang ${browser}, không cho đăng ký ở đây`, async ({ page }) => {
      await noKey(page)
      await openClock(page, { status, label: 'iPhone' })
      await expect(page.getByText(`Mở bằng ${browser} để chấm công`)).toBeVisible()
      await expect(page.getByRole('button', { name: 'Sao chép link' })).toBeVisible()
      await expect(page.getByRole('button', { name: /Tạo khoá|Đổi sang máy này|Đăng ký máy này/ })).toHaveCount(0)
      if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/app-khac-${os}-${status}.png` })
    })
  })

  test.describe('biểu tượng ở màn hình chính', () => {
    test.use({ userAgent: zalo.ios })
    test('vẫn chấm và tạo khoá như thường', async ({ page }) => {
      await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }))
      await openClock(page, { status: 'approved' })
      await expect(page.getByRole('button', { name: 'Tạo khoá' })).toBeVisible()
      await expect(page.getByText('Mở bằng Safari để chấm công')).toHaveCount(0)
    })
  })
})

// 22/12/2026: iCloud Private Relay / 1.1.1.1 on the office wifi.
test.describe('Máy ẩn địa chỉ mạng', () => {
  const key: Device = { status: 'approved', has_passkey: true, label: 'iPhone Safari' }
  test('iPhone: chỉ cách tắt, kiểm tra lại là chấm được', async ({ page }) => {
    const wifi: Record<string, unknown> = { ok: false, hidden: true }
    await openClock(page, key, undefined, wifi)
    await expect(page.getByText('Máy đang ẩn địa chỉ mạng', { exact: true })).toBeVisible()
    await expect(page.getByText('Tắt “Giới hạn theo dõi địa chỉ IP”')).toBeVisible()
    await expect(page.getByText('Nối wifi công ty')).toHaveCount(0)
    await expect(page.getByRole('button', { name: /Chấm vào/ })).toBeDisabled()
    wifi.ok = true; wifi.hidden = false
    await page.getByRole('button', { name: 'Kiểm tra lại' }).click()
    await expect(page.getByRole('button', { name: /Chấm vào/ })).toBeEnabled()
    await expect(page.getByText('Tắt ẩn địa chỉ IP để chấm công')).toHaveCount(0)
  })
  test('4G hoặc wifi khác: vẫn báo không phải wifi công ty', async ({ page }) => {
    await openClock(page, key, undefined, { ok: false, hidden: false })
    await expect(page.getByText('Không phải wifi công ty')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Kiểm tra lại' })).toHaveCount(0)
  })
  test.describe('Android', () => {
    test.use({ userAgent: 'Mozilla/5.0 (Linux; Android 11; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36' })
    test('chỉ cách tắt VPN', async ({ page }) => {
      await openClock(page, key, undefined, { ok: false, hidden: true })
      await expect(page.getByText('Tắt VPN để chấm công')).toBeVisible()
      await expect(page.getByText(/Giới hạn theo dõi/)).toHaveCount(0)
    })
  })
})
