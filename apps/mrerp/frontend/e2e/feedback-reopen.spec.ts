import { expect, test, type Page } from '@playwright/test'

// ADR 20261225-gop-y-dong-va-xin-mo-lai (TASK-CT-022): a closed issue takes no comment; asking to reopen it, the reviewer's answer, and opening it from a notification. The server is mocked.
const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222'
type Role = 'staff' | 'reviewer'
interface Entry { uuid: string; author: { uuid: string; name: string }; action: string; body: string; parent: string | null; attachments: never[]; created_at: string }

async function open(page: Page, o: { role?: Role; closed?: boolean; pending?: boolean; status?: string; url?: string; width?: number; height?: number } = {}) {
  const role = o.role ?? 'staff', at = '2026-12-25T09:00:00+07:00'
  const entry = (uuid: string, action: string, body = '', parent: string | null = null): Entry => ({ uuid, author: { uuid: 'x', name: 'Demo Hai' }, action, body, parent, attachments: [], created_at: at })
  const s = { closed: o.closed ?? true, status: o.status ?? 'done', pending: !!o.pending, sent: [] as unknown[], comments: 0, conflict: false, details: [] as string[],
    log: [entry('c1', '', 'Bình luận cũ'), entry('c2', '', 'Trả lời cũ', 'c1'), entry('h1', 'approve'), entry('h2', 'start'), entry('h3', 'done'), ...(o.closed === false ? [] : [entry('h4', 'close')]), ...(o.pending ? [entry('h5', 'ask_reopen', 'Vẫn còn lỗi')] : [])] }
  const actions = () => !s.closed || s.status !== 'done' ? [] : role === 'reviewer' ? ['reopen', ...(s.pending ? ['deny_reopen'] : [])] : s.pending ? [] : ['ask_reopen']
  const issue = (uuid: string) => uuid === B
    ? { uuid: B, number: 8, kind: 'bug', title: 'Góp ý Demo tám', status: 'approved', closed: false, reopen_pending: false, author: { uuid: 'x', name: 'Demo Hai' }, comment_count: 0, vote_count: 0, voted: false, created_at: at, updated_at: at }
    : { uuid: A, number: 7, kind: 'bug', title: 'Góp ý Demo bảy', status: s.status, closed: s.closed, reopen_pending: s.pending, author: { uuid: 'x', name: 'Demo Hai' }, comment_count: 2, vote_count: 1, voted: false, created_at: at, updated_at: at }
  const detail = (uuid: string) => ({ ...issue(uuid), body: 'Mô tả lỗi Demo.', attachments: [], actions: uuid === B ? [] : actions(), comments: uuid === B ? [] : s.log })
  const note = (uuid: string, target: string, title: string) => ({ uuid, kind: 'feedback', kind_label: 'Góp ý', title, body: '', target_type: 'feedback', target_uuid: target, is_read: false, read_at: null, created_at: at })
  await page.setViewportSize({ width: o.width ?? 1280, height: o.height ?? 800 })
  await page.context().route('**/api/**', async (route) => {
    const r = route.request(), url = new URL(r.url()), p = url.pathname, json = (body: unknown, status = 200) => route.fulfill({ status, json: body })
    if (p.endsWith('/auth/session/')) return json({ authenticated: true, username: 'me', employee_uuid: 'me', employee_code: 'DEMO001', display_name: 'Demo Một', rank: 'staff', profile_confirmed: true, start_screen: 'notes', capabilities: [] })
    if (p === '/api/v1/dashboard/') return json({ general: { guides: [], company_posts: [] }, private: { notifications: [note('n7', A, 'Góp ý #7 không được mở lại'), note('n8', B, 'Bình luận mới ở góp ý #8')], unread_count: 2, warnings: [] } })
    if (p === '/api/v1/feedback/') { const closed = url.searchParams.get('state') === 'closed'; const rows = [issue(A), issue(B)].filter((x) => x.closed === closed); return json({ count: rows.length, page: 1, page_size: 20, open_count: s.closed ? 1 : 2, closed_count: s.closed ? 1 : 0, results: rows }) }
    const m = /^\/api\/v1\/feedback\/([\w-]{36})\/(actions\/|comments\/)?$/.exec(p)
    if (m?.[2] === 'comments/') { s.comments++; return s.conflict ? json({ code: 'conflict', detail: 'Góp ý đã đóng' }, 409) : json(entry('c9', '', r.postDataJSON().body)) }
    if (m?.[2] === 'actions/') {
      const body = r.postDataJSON(); s.sent.push(body)
      if (s.conflict) { s.pending = true; return json({ code: 'conflict', detail: 'Trạng thái góp ý không hợp lệ cho hành động này' }, 409) }
      s.log.push(entry(`h${s.log.length + 9}`, body.action, body.reason ?? ''))
      s.pending = body.action === 'ask_reopen'
      if (body.action === 'reopen') { s.closed = false; s.status = 'approved' }
      return json(detail(m[1]))
    }
    if (m) { s.details.push(m[1]); return json(detail(m[1])) }
    return json({ count: 0, next: null, previous: null, results: [] })
  })
  await page.goto(o.url ?? `/?workspace=feedback&feedback=${A}`)
  return s
}
const heading = (page: Page, n = 'bảy') => page.getByRole('heading', { name: `Góp ý Demo ${n}` })
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const history = (page: Page) => page.locator('section').filter({ has: page.getByRole('heading', { name: 'Lịch sử xử lý' }) })
const shot = (page: Page, name: string) => process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true }) : null

for (const [size, width, height] of [['desktop', 1280, 800], ['dien-thoai', 390, 844]] as const) test(`${size}: đã đóng thì không còn ô viết và nút Trả lời, bình luận cũ vẫn đọc được`, async ({ page }) => {
  await open(page, { width, height })
  await expect(heading(page)).toBeVisible()
  await expect(page.getByText('Góp ý đã đóng', { exact: true })).toBeVisible()
  await expect(page.getByText('Bình luận cũ')).toBeVisible(); await expect(page.getByText('Trả lời cũ')).toBeVisible()
  await expect(page.getByPlaceholder('Viết bình luận…')).toHaveCount(0); await expect(button(page, 'Trả lời')).toHaveCount(0)
  await shot(page, `da-dong-${size}`)

  await button(page, 'Xin mở lại').click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('button', { name: 'Gửi yêu cầu' })).toBeDisabled()
  await shot(page, `hop-xin-mo-lai-${size}`)
  await dialog.getByLabel('Lý do xin mở lại').fill('Vẫn còn lỗi'); await dialog.getByRole('button', { name: 'Gửi yêu cầu' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByText('Đang chờ mở lại')).toBeVisible(); await expect(button(page, 'Xin mở lại')).toHaveCount(0)
  await expect(history(page)).toContainText('đã xin mở lại'); await expect(history(page)).toContainText('Lý do: Vẫn còn lỗi')
  await expect(page.getByText('Góp ý đã đóng', { exact: true })).toBeVisible()
  await shot(page, `dang-cho-${size}`)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
})

test('người duyệt: đang chờ thì có Mở lại và Từ chối mở lại; từ chối kèm lý do', async ({ page }) => {
  const s = await open(page, { role: 'reviewer', pending: true })
  await expect(page.getByText('Đang chờ mở lại')).toBeVisible(); await expect(button(page, 'Mở lại')).toBeVisible()
  await shot(page, 'nguoi-duyet-dang-cho-desktop')
  await button(page, 'Từ chối mở lại').click()
  await page.getByLabel('Lý do từ chối mở lại').fill('Đã sửa ở bản mới'); await button(page, 'Xác nhận từ chối').click()
  await expect(page.getByRole('dialog')).toHaveCount(0); await expect(page.getByText('Đang chờ mở lại')).toHaveCount(0)
  await expect(history(page)).toContainText('đã từ chối mở lại'); await expect(history(page)).toContainText('Lý do: Đã sửa ở bản mới')
  expect(s.sent).toEqual([{ action: 'deny_reopen', reason: 'Đã sửa ở bản mới' }])
  await expect(button(page, 'Mở lại')).toBeVisible()
})

test('người duyệt mở lại thì viết bình luận được ngay', async ({ page }) => {
  await open(page, { role: 'reviewer', pending: true })
  await button(page, 'Mở lại').click()
  await expect(page.getByPlaceholder('Viết bình luận…')).toBeVisible(); await expect(button(page, 'Trả lời')).toHaveCount(2)
  await expect(page.getByText('Đang chờ mở lại')).toHaveCount(0); await expect(history(page)).toContainText('đã mở lại')
})

test('góp ý bị từ chối: khoá và không có Xin mở lại', async ({ page }) => {
  await open(page, { status: 'rejected' })
  await expect(page.getByText('Góp ý đã đóng', { exact: true })).toBeVisible(); await expect(button(page, 'Xin mở lại')).toHaveCount(0)
})

test('có người xin trước thì báo lỗi, đóng hộp và hiện Đang chờ mở lại', async ({ page }) => {
  const s = await open(page); await expect(heading(page)).toBeVisible(); s.conflict = true
  await button(page, 'Xin mở lại').click(); await page.getByLabel('Lý do xin mở lại').fill('Tôi cũng xin'); await button(page, 'Gửi yêu cầu').click()
  await expect(page.getByText('Trạng thái góp ý không hợp lệ')).toBeVisible(); await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByText('Đang chờ mở lại')).toBeVisible()
})

test('gửi bình luận khi vừa bị đóng: báo lỗi và giữ chữ đã gõ', async ({ page }) => {
  const s = await open(page, { closed: false, status: 'in_progress' }); s.conflict = true
  const box = page.getByPlaceholder('Viết bình luận…')
  await box.fill('Chữ đang gõ'); await button(page, 'Bình luận').click()
  await expect(page.getByText('Góp ý đã đóng')).toBeVisible(); await expect(box).toHaveValue('Chữ đang gõ'); expect(s.comments).toBe(1)
})

test('tab Đã đóng có nhãn Xin mở lại khi đang chờ', async ({ page }) => {
  await open(page, { pending: true, url: '/?workspace=feedback' })
  await page.getByText('Đã đóng (1)').click()
  await expect(page.getByRole('button', { name: /Góp ý Demo bảy/ })).toContainText('Xin mở lại')
  await shot(page, 'danh-sach-da-dong-desktop')
})

test('bấm thông báo mở đúng góp ý: từ màn khác, khi đang xem góp ý khác, F5 vẫn ở đó, quay lại thì thôi', async ({ page }) => {
  const s = await open(page, { url: '/' })
  const tap = async (title: string) => { await page.getByRole('button', { name: /^Thông báo/ }).click(); await page.getByRole('dialog', { name: 'Thông báo của tôi' }).getByText(title).click() }
  await tap('Góp ý #7 không được mở lại'); await expect(heading(page)).toBeVisible()
  await expect(page.getByText('Góp ý đã đóng', { exact: true })).toBeVisible()
  expect(s.details).toEqual([A]) // asked once
  await tap('Bình luận mới ở góp ý #8'); await expect(heading(page, 'tám')).toBeVisible()
  await page.reload(); await expect(heading(page, 'tám')).toBeVisible()
  await button(page, 'Quay lại').click(); await expect(button(page, 'Gửi góp ý')).toBeVisible(); expect(page.url()).not.toContain('feedback=')
  await tap('Góp ý #7 không được mở lại'); await expect(heading(page)).toBeVisible() // also from the list
  // Leaving the screen ends the link: coming back shows the list.
  await page.getByRole('button', { name: 'Ghi chú' }).first().click(); await expect(heading(page)).toHaveCount(0); await expect(page).not.toHaveURL(/feedback=/)
  await page.getByRole('button', { name: 'Góp ý & Báo lỗi' }).first().click(); await expect(button(page, 'Gửi góp ý')).toBeVisible()
})
