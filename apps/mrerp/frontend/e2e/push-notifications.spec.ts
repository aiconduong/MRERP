import { expect, test, type Page } from '@playwright/test'

// ADR-0184: notifications on the phone's lock screen. The server is mocked; the service worker (public/sw.js) is the real one.
// The small headless build refuses every notification; the full one shows them.
test.use({ channel: 'chromium' })
const KEY = 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8'
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1'
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36'
const note = { uuid: '11111111-1111-4111-8111-111111111111', kind: 'attendance', kind_label: 'Chấm công', title: 'HCNS đã duyệt giải trình', body: 'Ngày 22/12', target_type: 'attendance_clock', target_uuid: null, is_read: false, read_at: null, created_at: '2026-12-23T08:00:00+07:00' }
interface Server { person: string; groups: string[]; devices: string[]; calls: string[]; notes: unknown[] }

async function mock(page: Page, over: Partial<Server> = {}) {
  const s: Server = { person: 'an', groups: ['requests', 'clock', 'work'], devices: [], calls: [], notes: [note], ...over }
  await page.context().route('**/api/**', async (route) => {
    const r = route.request(), p = new URL(r.url()).pathname
    if (p.endsWith('/auth/session/')) return route.fulfill({ json: { authenticated: s.person !== '', auth_method: 'native', username: s.person, employee_uuid: s.person, employee_code: 'MRE009', display_name: s.person, rank: 'staff', profile_confirmed: true, start_screen: 'notes', capabilities: [] } })
    if (p.endsWith('/auth/logout/')) { s.calls.push('logout'); return route.fulfill({ status: 204 }) }
    if (p.endsWith('/push/device/')) { s.calls.push('device'); s.devices = [r.postDataJSON().endpoint]; expect(r.postDataJSON().p256dh).toMatch(/^[\w-]{4,}$/); return route.fulfill({ json: { ok: true } }) }
    if (p.endsWith('/push/device/remove/')) { s.calls.push('remove'); s.devices = s.devices.filter((d) => d !== r.postDataJSON().endpoint); return route.fulfill({ json: { ok: true } }) }
    if (p.endsWith('/settings/me/push/')) { if (r.method() === 'PUT') { s.groups = r.postDataJSON().groups; return route.fulfill({ json: { groups: s.groups } }) } return route.fulfill({ json: { public_key: KEY, groups: s.groups } }) }
    if (p.endsWith('/settings/me/')) return route.fulfill({ json: { social_notifications_enabled: true, mandatory_notifications: [], account_active: true, employment_status: 'official', employment_status_label: 'Chính thức', must_change_password: false, updated_at: '' } })
    if (p === '/api/v1/dashboard/') return route.fulfill({ json: { general: { guides: [], company_posts: [] }, private: { notifications: s.notes, unread_count: s.notes.length, warnings: [] } } })
    if (p.endsWith('/read/')) { s.calls.push('read'); return route.fulfill({ status: 204 }) }
    if (p.endsWith('/attendance-clock/status/')) return route.fulfill({ json: { employee: { id: 'an', name: 'An', code: 'MRE009', work_mode: 'office' }, today: '2026-12-23', now_local: '08:02', events: [], consent: { given: true, version: '1', text: '' }, device: { status: 'none', label: null, method: null, registered_at: null, passkey_at: null, has_passkey: false, reason: null, employee_has_approved: false, current_label: null }, wifi: { required: false, configured: true, ok: true, verified: true, ip: null, can_setup: false }, next: 'in', checked_in: false, last_out: null, flag_text: {}, quick: true, selfie: false, can_review: false, can_view_team: false, exception: null } })
    if (p.endsWith('/people/avatars/')) return route.fulfill({ json: { photos: [], removed_reason: '' } })
    return route.fulfill({ json: { count: 0, next: null, previous: null, results: [] } })
  })
  return s
}
/** The phone's side: what it answers to the question, and Apple / Google's subscription (kept across reloads). */
async function phone(page: Page, o: { answer?: string; permission?: string; standalone?: boolean; noPush?: boolean } = {}) {
  await page.addInitScript((o) => {
    if (o.standalone !== undefined) Object.defineProperty(navigator, 'standalone', { value: o.standalone })
    if (o.noPush) { delete (window as any).PushManager; return }
    const has = () => localStorage.getItem('test-sub'), buf = (v: string) => new TextEncoder().encode(v).buffer
    const bin = (k: string) => Uint8Array.from(atob(k.replace(/-/g, '+').replace(/_/g, '/') + '='), (c) => c.charCodeAt(0)).buffer
    const sub = () => ({ endpoint: 'https://web.push.apple.com/' + has(), options: { applicationServerKey: bin(localStorage.getItem('test-key')!) }, getKey: (n: string) => buf(n + '-key'), unsubscribe: async () => { localStorage.removeItem('test-sub'); return true } })
    PushManager.prototype.getSubscription = async () => (has() ? sub() as any : null)
    PushManager.prototype.subscribe = async (p: any) => { let t = ''; new Uint8Array(p.applicationServerKey.buffer ?? p.applicationServerKey).forEach((b) => { t += String.fromCharCode(b) }); localStorage.setItem('test-key', btoa(t).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '')); localStorage.setItem('test-sub', 'phone' + Date.now()); return sub() as any }
    if (o.permission && !localStorage.getItem('test-perm')) localStorage.setItem('test-perm', o.permission)
    Object.defineProperty(Notification, 'permission', { get: () => localStorage.getItem('test-perm') ?? 'default' })
    Notification.requestPermission = async () => { localStorage.setItem('test-perm', o.answer ?? 'granted'); return (o.answer ?? 'granted') as any }
  }, o)
}
const prompt = (page: Page) => page.getByRole('region', { name: 'Bật thông báo' })
const ready = (page: Page) => expect(page.getByRole('button', { name: /^Thông báo/ })).toBeVisible()

test.describe('iPhone mở từ màn hình chính', () => {
  test.use({ userAgent: IPHONE, viewport: { width: 390, height: 844 } })

  test('bật một lần, tải lại không hỏi nữa, chọn loại, tắt được', async ({ page }) => {
    const s = await mock(page); await phone(page, { standalone: true })
    await page.goto('/')
    await prompt(page).getByRole('button', { name: 'Bật thông báo' }).click()
    await expect(prompt(page)).toHaveCount(0)
    expect(s.devices).toHaveLength(1)
    await page.reload(); await ready(page)
    await expect.poll(() => s.calls.filter((c) => c === 'device').length).toBe(2)
    await expect(prompt(page)).toHaveCount(0)
    await page.goto('/?workspace=settings')
    await expect(page.getByLabel('Điện thoại này')).toBeChecked()
    await expect(page.getByLabel('Bảng tin, tặng sao', { exact: true })).not.toBeChecked()
    await page.getByLabel('Bảng tin, tặng sao', { exact: true }).click()
    await expect.poll(() => s.groups).toEqual(['requests', 'clock', 'work', 'feed'])
    await page.getByLabel('Điện thoại này').click()
    await expect(page.getByLabel('Điện thoại này')).not.toBeChecked()
    await expect(page.getByLabel('Chấm công', { exact: true })).toBeDisabled()
    expect(s.devices).toHaveLength(0)
  })

  test('Để sau thì thôi hỏi, vẫn bật được ở Cài đặt', async ({ page }) => {
    const s = await mock(page); await phone(page, { standalone: true })
    await page.goto('/')
    await prompt(page).getByRole('button', { name: 'Để sau' }).click()
    await page.reload(); await ready(page); await page.waitForTimeout(500)
    await expect(prompt(page)).toHaveCount(0)
    await page.goto('/?workspace=settings')
    await page.getByLabel('Điện thoại này').click()
    await expect(page.getByLabel('Điện thoại này')).toBeChecked()
    expect(s.devices).toHaveLength(1)
  })

  test('từ chối thì chỉ chỗ mở lại', async ({ page }) => {
    const s = await mock(page); await phone(page, { standalone: true, answer: 'denied' })
    await page.goto('/')
    await prompt(page).getByRole('button', { name: 'Bật thông báo' }).click()
    await expect(prompt(page)).toHaveCount(0)
    await page.goto('/?workspace=settings')
    await expect(page.getByText('Đang bị chặn. Mở Cài đặt iPhone → Thông báo → MR ECOM')).toBeVisible()
    expect(s.devices).toHaveLength(0)
  })

  test('đăng xuất thì máy thôi nhận, người khác đăng nhập phải tự bật', async ({ page }) => {
    const s = await mock(page); await phone(page, { standalone: true })
    await page.goto('/')
    await prompt(page).getByRole('button', { name: 'Bật thông báo' }).click()
    await expect(prompt(page)).toHaveCount(0)
    await page.getByRole('button', { name: 'Mở menu' }).click()
    await page.locator('.dx-user button').first().click()
    await page.getByRole('menuitem', { name: 'Đăng xuất' }).click()
    await expect.poll(() => s.calls.slice(-2)).toEqual(['remove', 'logout'])
    expect(s.devices).toHaveLength(0)
    s.person = 'binh'; await page.reload()
    await expect(prompt(page)).toBeVisible()
    expect(s.devices).toHaveLength(0)
    s.person = 'an'; await page.reload() // An again: back without being asked
    await expect.poll(() => s.devices.length).toBe(1)
  })

  test('phiên hết hạn rồi người khác đăng nhập: máy bỏ đăng ký cũ', async ({ page }) => {
    const s = await mock(page); await phone(page, { standalone: true })
    await page.goto('/')
    await prompt(page).getByRole('button', { name: 'Bật thông báo' }).click()
    await expect(prompt(page)).toHaveCount(0)
    s.person = 'binh'; await page.reload()
    await expect(prompt(page)).toBeVisible()
    expect(await page.evaluate(() => localStorage.getItem('test-sub'))).toBeNull()
  })

  test('mở bằng Safari: không hỏi, Cài đặt chỉ sang biểu tượng', async ({ page }) => {
    await mock(page); await phone(page, { standalone: false, noPush: true })
    await page.goto('/?workspace=settings')
    await expect(page.getByText('Mở ERP từ biểu tượng ngoài màn hình chính để bật')).toBeVisible()
    await page.goto('/'); await ready(page); await page.waitForTimeout(500)
    await expect(prompt(page)).toHaveCount(0)
  })

  test('iOS cũ: báo cần iOS 16.4', async ({ page }) => {
    await mock(page); await phone(page, { standalone: true, noPush: true })
    await page.goto('/?workspace=settings')
    await expect(page.getByText('Cần iOS 16.4 trở lên')).toBeVisible()
  })
})

test.describe('Android', () => {
  test.use({ userAgent: ANDROID, viewport: { width: 360, height: 780 } })

  test('điện thoại nhận thông báo và bấm vào mở đúng màn', async ({ page, context, baseURL }) => {
    const s = await mock(page)
    await context.grantPermissions(['notifications'], { origin: baseURL })
    await phone(page, { answer: 'granted' })
    await page.goto('/')
    await prompt(page).getByRole('button', { name: 'Bật thông báo' }).click()
    await expect(prompt(page)).toHaveCount(0)
    const cdp = await context.newCDPSession(page)
    const found = new Promise<string>((done) => cdp.on('ServiceWorker.workerRegistrationUpdated', (e) => { if (e.registrations[0]) done(e.registrations[0].registrationId) }))
    await cdp.send('ServiceWorker.enable')
    await cdp.send('ServiceWorker.deliverPushMessage', { origin: new URL(baseURL!).origin, registrationId: await found, data: JSON.stringify({ uuid: note.uuid, title: note.title, body: note.body }) })
    const shown = () => page.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map((n) => [n.title, n.body, n.data.uuid]))
    await expect.poll(shown).toEqual([[note.title, note.body, note.uuid]])
    await expect(page.locator('.dx-title')).toHaveText('Ghi chú')
    const worker = context.serviceWorkers()[0]
    await worker.evaluate(async () => { const sw = self as any; const [n] = await sw.registration.getNotifications(); sw.dispatchEvent(new (sw.NotificationEvent)('notificationclick', { notification: n })) })
    await expect(page.locator('.dx-title')).toHaveText('Chấm công')
    await expect.poll(() => s.calls).toContain('read')
    expect(await shown()).toEqual([])
  })

  test('ERP đang đóng: mở từ thông báo vào đúng màn, thông báo cũ thì mở chuông', async ({ page }) => {
    const s = await mock(page); await phone(page)
    await page.goto(`/?notice=${note.uuid}`)
    await expect(page.locator('.dx-title')).toHaveText('Chấm công')
    expect(new URL(page.url()).search).toBe('')
    s.notes = []
    await page.goto(`/?notice=${note.uuid}`)
    await expect(page.getByRole('dialog', { name: 'Thông báo của tôi' })).toBeVisible()
  })
})

test('máy tính: không hỏi, không có mục điện thoại', async ({ page }) => {
  await mock(page); await phone(page)
  await page.goto('/?workspace=settings')
  await expect(page.getByLabel('Bảng tin, tặng sao trong ERP')).toBeVisible()
  await page.waitForTimeout(500)
  await expect(page.getByText('Thông báo trên điện thoại')).toHaveCount(0)
  await expect(prompt(page)).toHaveCount(0)
})
