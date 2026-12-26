import { expect, test, type Page, type Route } from '@playwright/test'

// User 26/12/2026: a sound when something new arrives, a different one for a new chat message, and a switch for both.
// The page says which sound it plays with a `mrerp:sound` event; that is what is read here.
test.use({ timezoneId: 'Asia/Ho_Chi_Minh', locale: 'vi-VN', viewport: { width: 1440, height: 900 } })

async function open(page: Page) {
  const s = { unread: 0, muted: false, notices: [] as { uuid: string; target_type: string; is_read: boolean }[] }
  await page.route('**/api/**', (route: Route) => {
    const path = new URL(route.request().url()).pathname, json = (body: unknown) => route.fulfill({ json: body })
    if (path.endsWith('/auth/session/')) return json({ authenticated: true, username: 'demo', display_name: 'Demo Một', employee_code: 'DEMO001', employee_uuid: 'e1', rank: 'staff', capabilities: [], profile_confirmed: true, profile_ready: true })
    if (path.endsWith('/chat/conversations/')) return json([{ id: 'c1', kind: 'direct', name: 'Demo Hai', peer: null, members_count: 2, muted: s.muted, unread: s.unread, stamp: String(s.unread), last: null }])
    if (path.endsWith('/api/v1/dashboard/')) return json({ private: { unread_count: s.notices.filter(n => !n.is_read).length, notifications: s.notices.map(n => ({ ...n, kind: 'leave', kind_label: 'Nghỉ phép', title: 'Đơn nghỉ', body: '', target_uuid: null, read_at: null, created_at: '2026-12-26T02:00:00Z' })) } })
    return route.fulfill({ status: 403, json: { detail: 'No fixture' } })
  })
  await page.goto('/')
  await expect(page.getByRole('button', { name: /^Thông báo/ })).toBeVisible()
  await page.evaluate(() => { const w = window as unknown as { sounds: string[] }; w.sounds = []; window.addEventListener('mrerp:sound', e => w.sounds.push((e as CustomEvent).detail)) })
  const heard = () => page.evaluate(() => (window as unknown as { sounds: string[] }).sounds)
  // Asks both lists again, as the page does when news comes; the 1.5 s gap between two sounds is not what is tested.
  const news = async () => { await page.evaluate(() => { window.localStorage.removeItem('erp-sound-at'); document.dispatchEvent(new Event('visibilitychange')); window.dispatchEvent(new Event('mrerp:notifications-changed')) }); await page.waitForTimeout(400) }
  await news() // what was there when the page opened is not new
  return { s, heard, news }
}

test('a new message has its own sound, other news rings the bell, old news is silent', async ({ page }) => {
  const { s, heard, news } = await open(page)
  expect(await heard()).toEqual([])
  s.unread = 1; await news()
  expect(await heard()).toEqual(['message'])
  await news() // nothing more has come
  expect(await heard()).toEqual(['message'])
  s.notices = [{ uuid: 'n1', target_type: 'leave', is_read: false }]; await news()
  expect(await heard()).toEqual(['message', 'notice'])
  // The bell's row for a chat message does not ring a second time; a read row does not ring either.
  s.notices = [{ uuid: 'n3', target_type: 'leave', is_read: true }, { uuid: 'n2', target_type: 'chat', is_read: false }, ...s.notices]; await news()
  expect(await heard()).toEqual(['message', 'notice'])
  s.unread = 3; await news()
  expect(await heard()).toEqual(['message', 'notice', 'message'])
})

test('a muted conversation is silent, and so is everything once the switch is off', async ({ page }) => {
  const { s, heard, news } = await open(page)
  s.muted = true; s.unread = 2; await news()
  expect(await heard()).toEqual([])
  await page.getByRole('button', { name: 'Cài đặt' }).click()
  const toggle = page.getByRole('dialog', { name: 'Cài đặt hệ thống' }).locator('label', { hasText: 'Âm thanh thông báo' })
  await expect(toggle).toContainText('Đang bật')
  await toggle.click()
  await expect(toggle).toContainText('Đang tắt')
  s.muted = false; s.unread = 5; s.notices = [{ uuid: 'n1', target_type: 'leave', is_read: false }]; await news()
  expect(await heard()).toEqual([])
  expect(await page.evaluate(() => window.localStorage.getItem('erp-sound'))).toBe('0')
  await toggle.click() // on again: plays a sample so the person hears what it is
  await expect(toggle).toContainText('Đang bật')
  expect(await heard()).toEqual(['notice'])
})
