import { devices, expect, test, type Page } from '@playwright/test'

// ADR-0154 (22/12/2026): a phone whose browser lost its id, but whose owner has an approved key, proves itself without HR.
const { defaultBrowserType: _browser, ...iphone } = devices['iPhone 13']
test.use(iphone)

type Device = { status: string; can_recover?: boolean; has_passkey?: boolean; label?: string | null }

async function openClock(page: Page, device: Device, createError?: [string, string]) {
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
      wifi: { required: true, configured: true, ok: true, verified: true, ip: '203.0.113.1', can_setup: false },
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
