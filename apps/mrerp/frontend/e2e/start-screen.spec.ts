import { expect, test, type Page } from '@playwright/test'
import { pickOption } from './helpers/dropdown'

// User 22/12/2026 (ADR-0181): choose in "Hồ sơ của tôi" which screen the app opens on. The server is mocked.
const me = { uuid: 'me', employee_code: 'MRE009', display_name: 'Lê Minh An', employment_status: 'official', employment_status_label: 'Chính thức', rank: 'staff', version: 1, profile_confirmed_at: '2026-12-18T00:00:00Z', job_title_options: [], phone: '', email: '', bank_name: '', bank_account: '', bank_qr_url: null }
// Chấm công in the shape the server sends; without it that screen cannot draw.
const clock = { employee: { id: 'me', name: 'Lê Minh An', code: 'MRE009', work_mode: 'office' }, today: '2026-12-22', now_local: '08:10', events: [], consent: { given: true, version: '1', text: '' },
  device: { status: 'none', label: null, method: null, registered_at: null, passkey_at: null, has_passkey: false, reason: null, employee_has_approved: false, current_label: null },
  wifi: { required: false, configured: true, ok: true, verified: true, ip: null, can_setup: false }, next: 'in', checked_in: false, last_out: null, flag_text: {}, quick: true, selfie: false, can_review: false, can_view_team: false, exception: null }

async function mock(page: Page, state: { start_screen?: string; profile_ready?: boolean; fail?: boolean }) {
  await page.context().route('**/api/**', async (route) => {
    const p = new URL(route.request().url()).pathname
    if (p.endsWith('/auth/session/')) return route.fulfill({ json: { authenticated: true, username: 'an', employee_uuid: 'me', employee_code: 'MRE009', display_name: 'Lê Minh An', rank: 'staff', profile_confirmed: true, profile_ready: state.profile_ready ?? true, start_screen: state.start_screen, capabilities: [], product_entitlements: ['mrerp'] } })
    if (p === '/api/v1/settings/me/start-screen/') {
      if (state.fail) return route.fulfill({ status: 400, json: { detail: 'Lỗi thử' } })
      state.start_screen = route.request().postDataJSON().start_screen
      return route.fulfill({ json: { start_screen: state.start_screen } })
    }
    if (p === '/api/v1/people/employees/me/') return route.fulfill({ json: me })
    if (p === '/api/v1/feed/highlights/') return route.fulfill({ json: { birthdays: [], newcomers: [] } })
    if (p === '/api/v1/feed/audience-options/') return route.fulfill({ json: { employees: [], teams: [] } })
    if (p === '/api/v1/attendance-clock/status/') return route.fulfill({ json: clock })
    if (p === '/api/v1/people/avatars/') return route.fulfill({ json: { photos: [], removed_reason: '' } })
    return route.fulfill({ json: { count: 0, next: null, previous: null, results: [] } })
  })
}
const title = (page: Page) => page.locator('.dx-title')

for (const [name, width, height] of [['máy tính', 1280, 800], ['điện thoại', 390, 844]] as const) test(`chọn màn hình mở đầu là Chấm công (${name})`, async ({ page }) => {
  await page.setViewportSize({ width, height })
  await mock(page, {})
  await page.goto('/')
  await expect(title(page)).toHaveText('Bảng tin')
  await page.goto('/?workspace=profile')
  const pick = page.getByLabel('Màn hình khi mở app')
  await expect(pick).toHaveText('Bảng tin')
  await pickOption(page, pick, 'Chấm công')
  await expect(page.getByText('Đã lưu màn hình mở đầu.')).toBeVisible()
  await expect(title(page)).toHaveText('Hồ sơ của tôi')
  await expect(pick).toHaveText('Chấm công')
  await page.screenshot({ path: `test-results/start-screen-${width}.png` })
  await page.goto('/')
  await expect(title(page)).toHaveText('Chấm công')
  await expect(page.getByRole('button', { name: /Chấm vào/ })).toBeVisible()
})

test('link, xác nhận hồ sơ và giá trị lạ vẫn đúng; lưu lỗi thì giữ lựa chọn cũ', async ({ page }) => {
  const state: Parameters<typeof mock>[1] = { start_screen: 'clock' }
  await mock(page, state)
  await page.goto('/?workspace=calendar')
  await expect(title(page)).toHaveText('Lịch')
  state.profile_ready = false
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Hoàn tất hồ sơ để dùng app' })).toBeVisible()
  state.profile_ready = true; state.start_screen = 'admin'
  await page.goto('/')
  await expect(title(page)).toHaveText('Bảng tin')
  state.start_screen = 'clock'; state.fail = true
  await page.goto('/?workspace=profile')
  await pickOption(page, page.getByLabel('Màn hình khi mở app'), 'Nghỉ & Công')
  await expect(page.getByText('Lỗi thử')).toBeVisible()
  await expect(page.getByLabel('Màn hình khi mở app')).toHaveText('Chấm công')
})
