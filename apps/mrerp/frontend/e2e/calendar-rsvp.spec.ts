import { expect, test, type Page } from '@playwright/test'

// TASK-CT-021: answering an invitation in Lịch closes the popup; its head and its answers stay on a phone's screen. The server is mocked.
test.use({ timezoneId: 'Asia/Ho_Chi_Minh', locale: 'vi-VN' })
const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date())

const long = {
  title: 'Họp chốt kế hoạch tháng và phân công người phụ trách từng phần việc của cả Team', description: Array.from({ length: 60 }, (_, i) => `Dòng nội dung số ${i + 1} của buổi họp.`).join('\n'),
  attendees: Array.from({ length: 30 }, (_, i) => ({ user_id: `u${i}`, status: 'pending', full_name: `Demo Người ${i + 1}`, avatar: null })),
  attachments: Array.from({ length: 6 }, (_, i) => ({ id: `f${i}`, kind: 'link', title: `Tệp số ${i + 1}`, url: 'https://example.com/a', size: null })),
}
async function open(page: Page, x: { width?: number; height?: number; url?: string; event?: object } = {}) {
  const s = { status: 'pending' as string, sent: [] as string[], fail: false, hold: null as Promise<void> | null }
  const ev = (id: string) => ({ id, title: id === 'e1' ? 'Họp Demo' : 'Họp khác', description: null, type_id: null, type_name: null, type_color: null, start_at: `${day}T${id === 'e1' ? '09' : '11'}:00`, end_at: `${day}T${id === 'e1' ? '10' : '12'}:00`, all_day: 0, location: null, meeting_link: null, reminder_minutes: 0,
    created_by: 'boss', creator_name: 'Demo Sếp', creator_avatar: null, attendees: [{ user_id: 'me', status: s.status, full_name: 'Demo Một', avatar: null }], attachments: [], attachment_count: 0, is_owner: false, can_edit: false, my_status: s.status, recurrence: null, ...x.event })
  await page.setViewportSize({ width: x.width ?? 1280, height: x.height ?? 800 })
  await page.context().route('**/api/**', async route => {
    const p = new URL(route.request().url()).pathname, json = (body: unknown, status = 200) => route.fulfill({ status, json: body })
    if (p.endsWith('/auth/session/')) return json({ authenticated: true, username: 'me', employee_uuid: 'me', employee_code: 'DEMO001', display_name: 'Demo Một', rank: 'staff', profile_confirmed: true, capabilities: [] })
    if (p === '/api/v1/calendar/types/') return json([])
    if (p === '/api/v1/calendar/events/') return json([ev('e1'), ev('e2')])
    const respond = /calendar\/events\/(e\d)\/respond\/$/.exec(p), one = /calendar\/events\/(e\d)\/$/.exec(p)
    if (respond) {
      s.sent.push(route.request().postDataJSON().status)
      if (s.hold) await s.hold
      if (s.fail) return json({ detail: 'Lỗi thử' }, 400)
      s.status = s.sent.at(-1)!
      return json(ev(respond[1]))
    }
    if (one) return json(ev(one[1]))
    return json({ detail: 'No fixture' }, 403)
  })
  await page.goto(x.url ?? '/?workspace=calendar&event=e1')
  if (!x.url || x.url.includes('event=')) await expect(answer(page, 'Tham gia')).toBeVisible()
  return s
}
const popup = (page: Page) => page.getByRole('dialog')
const answer = (page: Page, name: string) => popup(page).getByRole('button', { name, exact: true })
const inCalendar = (page: Page, name = 'Họp Demo') => page.getByRole('region', { name: 'Lịch', exact: true }).getByText(name).first()

for (const [name, status] of [['Tham gia', 'accepted'], ['Chưa chắc', 'pending'], ['Từ chối', 'declined']]) test(`${name}: lưu xong thì đóng, báo đã trả lời, mở lại đúng trạng thái`, async ({ page }) => {
  const s = await open(page)
  for (const label of ['Tham gia', 'Chưa chắc', 'Từ chối']) await expect(answer(page, label)).toHaveAttribute('aria-pressed', 'false')
  await answer(page, name).click()
  await expect(popup(page)).toHaveCount(0); await expect(page.getByText(`Đã trả lời: ${name}`)).toBeVisible()
  expect(s.sent).toEqual([status]); expect(page.url()).not.toContain('event=')
  // The page under it takes a press at once: open the same event from the calendar.
  await inCalendar(page).click({ timeout: 2000 })
  if (status === 'pending') {
    for (const label of ['Tham gia', 'Chưa chắc', 'Từ chối']) {
      await expect(answer(page, label)).toHaveAttribute('aria-pressed', 'false')
      await expect(answer(page, label)).toBeEnabled()
    }
    await answer(page, 'Từ chối').click()
  } else {
    await expect(answer(page, name)).toHaveAttribute('aria-pressed', 'true')
    await expect(answer(page, name)).toBeDisabled()
    await answer(page, name === 'Từ chối' ? 'Tham gia' : 'Từ chối').click()
    await expect(page.getByRole('alertdialog')).toBeVisible()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Đổi', exact: true }).click()
  }
  await expect(popup(page)).toHaveCount(0); expect(s.sent).toHaveLength(2)
})

for (const width of [1366, 375]) test(`đã trả lời thì khóa nút đang chọn, đổi câu trả lời hỏi lại ở ${width}px`, async ({ page }) => {
  const s = await open(page, { width, height: 768, event: { my_status: 'accepted' } })
  await expect(answer(page, 'Tham gia')).toHaveAttribute('aria-pressed', 'true')
  await expect(answer(page, 'Tham gia')).toBeDisabled()
  await answer(page, 'Từ chối').click()
  const confirm = page.getByRole('alertdialog')
  await expect(confirm).toBeVisible()
  await expect(confirm).toContainText('Đổi câu trả lời?')
  await expect(confirm).toContainText('Bạn đang chọn “Tham gia”. Đổi sang “Từ chối”?')
  // Hủy and Esc close only the confirm dialog; the event popup stays open and no API call is made.
  await confirm.getByRole('button', { name: 'Hủy', exact: true }).click()
  await expect(confirm).toHaveCount(0); await expect(popup(page)).toBeVisible(); expect(s.sent).toEqual([])
  await answer(page, 'Chưa chắc').click(); await expect(confirm).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(confirm).toHaveCount(0); await expect(popup(page)).toBeVisible(); expect(s.sent).toEqual([])
  // Confirming sends once and closes the event popup.
  await answer(page, 'Từ chối').click(); await expect(confirm).toBeVisible()
  await confirm.getByRole('button', { name: 'Đổi', exact: true }).click()
  await expect(confirm).toHaveCount(0); await expect(popup(page)).toHaveCount(0)
  await expect(page.getByText('Đã trả lời: Từ chối')).toBeVisible()
  expect(s.sent).toEqual(['declined'])
})

test('mở từ thông báo rồi trả lời: F5 không bật lại popup', async ({ page }) => {
  await open(page); await answer(page, 'Tham gia').click(); await expect(popup(page)).toHaveCount(0)
  await page.reload(); await expect(inCalendar(page)).toBeVisible(); await expect(popup(page)).toHaveCount(0)
})

test('lưu lỗi thì popup ở lại và gửi lại được; đang gửi thì không bấm lặp', async ({ page }) => {
  const s = await open(page); s.fail = true
  let free = () => {}; s.hold = new Promise<void>(done => { free = done })
  await answer(page, 'Tham gia').dblclick()
  for (const name of ['Tham gia', 'Chưa chắc', 'Từ chối']) await expect(answer(page, name)).toBeDisabled()
  free(); await expect(page.getByText('Lỗi thử')).toBeVisible(); expect(s.sent).toHaveLength(1)
  await expect(popup(page)).toBeVisible(); await expect(answer(page, 'Tham gia')).toBeEnabled(); await expect(page.getByText(/Đã trả lời/)).toHaveCount(0)
  s.fail = false; s.hold = null; await answer(page, 'Tham gia').click(); await expect(popup(page)).toHaveCount(0)
})

test('đóng khi đang gửi rồi mở sự kiện khác: trả lời về không đóng nhầm', async ({ page }) => {
  const s = await open(page); let free = () => {}; s.hold = new Promise<void>(done => { free = done })
  await answer(page, 'Tham gia').click(); await popup(page).getByRole('button', { name: 'Đóng' }).click()
  await inCalendar(page, 'Họp khác').click(); await expect(page.getByRole('dialog', { name: 'Họp khác' })).toBeVisible()
  free(); await expect(page.getByText('Đã trả lời: Tham gia')).toBeVisible(); await expect(page.getByRole('dialog', { name: 'Họp khác' })).toBeVisible()
})

/** Room taken by the phone itself: a home-screen app draws under the status bar (viewport-fit=cover). */
const none = { top: 0, bottom: 0 }
for (const [width, height, inset] of [[390, 844, none], [375, 667, none], [390, 600, none], [390, 844, { top: 59, bottom: 34 }]] as const) for (const kind of ['dài', 'tiêu đề rất dài'] as const)
  test(`sự kiện ${kind} ở ${width}×${height}, viền máy ${inset.top}/${inset.bottom}: ✕ và nút trả lời trong màn hình, giữa cuộn`, async ({ page }) => {
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Emulation.setSafeAreaInsetsOverride' as never, { insets: { top: inset.top, topMax: inset.top, bottom: inset.bottom, bottomMax: inset.bottom } } as never)
    await open(page, { width, height, event: kind === 'dài' ? long : { ...long, title: 'Họp kế hoạch '.repeat(40).trim() } })
    for (const target of [popup(page).getByRole('button', { name: 'Đóng' }), ...['Tham gia', 'Chưa chắc', 'Từ chối'].map(name => answer(page, name))]) {
      const box = (await target.boundingBox())!
      expect(box.y).toBeGreaterThanOrEqual(inset.top); expect(box.y + box.height).toBeLessThanOrEqual(height - inset.bottom)
      await target.click({ trial: true, timeout: 2000 })
    }
    await popup(page).getByText('Tệp số 6').scrollIntoViewIfNeeded(); await expect(popup(page).getByText('Tệp số 6')).toBeInViewport()
    await expect(popup(page).getByRole('button', { name: 'Đóng' })).toBeInViewport({ ratio: 1 })
    await popup(page).getByRole('button', { name: 'Đóng' }).click(); await expect(popup(page)).toHaveCount(0)
  })

test('popup Tạo sự kiện (dùng chung khung) nằm gọn dưới thanh trạng thái', async ({ page }) => {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setSafeAreaInsetsOverride' as never, { insets: { top: 59, topMax: 59, bottom: 34, bottomMax: 34 } } as never)
  await open(page, { width: 390, height: 600, url: '/?workspace=calendar' })
  await page.getByRole('button', { name: 'Tạo sự kiện' }).click()
  const box = (await popup(page).boundingBox())!
  expect(box.y).toBeGreaterThanOrEqual(59); expect(box.y + box.height).toBeLessThanOrEqual(566)
  await popup(page).getByRole('button', { name: 'Đóng' }).click(); await expect(popup(page)).toHaveCount(0)
})
