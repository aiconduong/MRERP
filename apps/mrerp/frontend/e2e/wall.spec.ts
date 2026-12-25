import { expect, test, type Page, type Route } from '@playwright/test'

// ADR-0195: Trang cá nhân (wall). The server is played here by a small in-memory copy of its contract.
test.use({ timezoneId: 'Asia/Ho_Chi_Minh', locale: 'vi-VN', viewport: { width: 1366, height: 900 } })

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const today = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Ho_Chi_Minh' }))
const people = [
  { uuid: uid(1), code: 'DEMO001', name: 'Demo Một', title: 'Ads Facebook', team: 'Demo', day: 14, month: 5 },
  { uuid: uid(2), code: 'DEMO002', name: 'Demo Hai', title: 'Ads Google', team: 'Demo', day: today.getDate(), month: today.getMonth() + 1 },
]
const by = (who: string) => people.find(p => p.uuid === who || p.code === who)!
type Post = { uuid: string; author: string; wall: string | null; content: string }

async function open(page: Page) {
  let n = 10
  const posts: Post[] = [{ uuid: uid(++n), author: uid(2), wall: null, content: 'Bài Bảng tin của Hai' }, { uuid: uid(++n), author: uid(2), wall: uid(1), content: 'Hai viết cho Một' }]
  const sent: { wall: string | null; content: string }[] = []
  const opened: string[][] = []
  const view = (p: Post) => ({ uuid: p.uuid, author: p.author, author_name: by(p.author).name, author_code: by(p.author).code, content: p.content, company_scope: true, audience_employees: [], audience_employee_names: [], audience_teams: [], audience_team_names: [],
    is_official: false, shared_post: null, attachments: [], comments: [], reaction_summary: { counts: { like: 0, love: 0, celebrate: 0, support: 0, insightful: 0 }, mine: null }, deleted_at: null, deletion_mode: '',
    can_delete: p.author === uid(1) || p.wall === uid(1), pinned: false, can_pin: false, can_edit: p.author === uid(1), edited_at: null, created_at: new Date().toISOString(),
    wall_owner: p.wall ? { uuid: p.wall, name: by(p.wall).name, code: by(p.wall).code } : null })
  await page.route('**/api/**', (route: Route) => {
    const req = route.request(), url = new URL(req.url()), path = url.pathname, json = (body: unknown, status = 200) => route.fulfill({ status, json: body })
    if (path.endsWith('/auth/session/')) return json({ authenticated: true, username: 'demo', display_name: 'Demo Một', employee_code: 'DEMO001', employee_uuid: uid(1), rank: 'staff', capabilities: ['feed_domain.add_post'], profile_confirmed: true })
    if (path.endsWith('/feed/posts/') && req.method() === 'POST') {
      const raw = req.postData() ?? '', field = (name: string) => new RegExp(`name="${name}"\\r\\n\\r\\n([^\\r]*)`).exec(raw)?.[1] ?? ''
      const made = { uuid: uid(++n), author: uid(1), wall: field('wall_owner_uuid') || null, content: field('content') }
      sent.push({ wall: made.wall, content: made.content }); posts.unshift(made)
      return json(view(made), 201)
    }
    if (path.endsWith('/feed/posts/')) {
      const who = url.searchParams.get('wall'), owner = who ? by(who) : null
      const list = owner ? posts.filter(p => p.wall === owner.uuid || (p.author === owner.uuid && !p.wall)) : posts.filter(p => !p.wall)
      return json({ count: list.length, next: null, previous: null, results: list.map(view) })
    }
    const wall = /feed\/walls\/([^/]+)\/$/.exec(path)
    if (wall) { const o = by(decodeURIComponent(wall[1])), me = o.uuid === uid(1)
      return json({ person: { uuid: o.uuid, employee_code: o.code, display_name: o.name, job_title: o.title, team_name: o.team, stars: o.uuid === uid(2) ? 12 : 0, working: true, birthday: { day: o.day, month: o.month } }, is_me: me, can_write: true, can_message: !me,
        counts: { wall: posts.filter(p => p.wall === o.uuid).length, own: posts.filter(p => p.author === o.uuid && !p.wall).length, notes: posts.filter(p => p.wall === o.uuid && p.author !== o.uuid).length, wishes: posts.filter(p => p.wall === o.uuid && p.author !== o.uuid).length },
        star_gifts: o.uuid === uid(2) ? [{ uuid: uid(800), amount: 5, message: 'Làm rất chắc tay', created_at: new Date().toISOString() }] : [],
        teammates: people.filter(p => p !== o).map(p => ({ uuid: p.uuid, employee_code: p.code, display_name: p.name, job_title: p.title })) }) }
    if (path.endsWith('/feed/highlights/')) return json({ birthdays: [{ employee_uuid: uid(2), display_name: 'Demo Hai', team_name: 'Demo', job_title: 'Ads Google', day: people[1].day, month: people[1].month, is_today: true }], newcomers: [] })
    if (path.endsWith('/feed/audience-options/')) return json({ employees: [], teams: [] })
    if (path.endsWith('/chat/conversations/') && req.method() === 'POST') { opened.push(req.postDataJSON().member_codes)
      return json({ id: uid(900), kind: 'direct', name: 'Demo Hai', peer: { code: 'DEMO002', name: 'Demo Hai', title: 'Ads Google', working: true }, members_count: 2, muted: false, unread: 0, stamp: '1', last: null }, 201) }
    if (path.endsWith('/chat/conversations/')) return json(opened.length ? [{ id: uid(900), kind: 'direct', name: 'Demo Hai', peer: { code: 'DEMO002', name: 'Demo Hai', title: 'Ads Google', working: true }, members_count: 2, muted: false, unread: 0, stamp: '1', last: null }] : [])
    if (/chat\/conversations\/[\w-]+\/messages\/$/.test(path)) return json({ has_more: false, messages: [] })
    if (path.includes('/chat/')) return json({ ok: true })
    if (path.endsWith('/avatars/')) return json({ photos: [], removed_reason: '' })
    if (path.endsWith('/rewards/leaderboard/')) return json([])
    return json({ count: 0, next: null, previous: null, results: [] })
  })
  await page.goto('/')
  return { sent, opened }
}

test('lời chúc sinh nhật lên trang của người đó, không lên Bảng tin', async ({ page }) => {
  const server = await open(page)
  await expect(page.getByText('Hai viết cho Một')).toHaveCount(0) // a wall post is not on Bảng tin
  await page.getByTestId('birthday-today').getByRole('button', { name: 'Chúc mừng sinh nhật' }).click()
  await expect(page.getByRole('heading', { name: 'Demo Hai', level: 1 })).toBeVisible()
  await expect(page.getByTestId('wall-birthday')).toContainText('Hôm nay là sinh nhật Hai')
  await expect(page.getByLabel('Nội dung')).toHaveValue('Chúc mừng sinh nhật Demo Hai! 🎂')
  await page.getByRole('button', { name: 'Đăng', exact: true }).click()
  await expect(page.getByRole('article', { name: 'Bài của Demo Một' })).toContainText('Chúc mừng sinh nhật Demo Hai')
  expect(server.sent).toEqual([{ wall: uid(2), content: 'Chúc mừng sinh nhật Demo Hai! 🎂' }])
  await page.getByRole('button', { name: 'Quay lại' }).click()
  await expect(page.getByRole('heading', { name: 'Bảng tin', level: 1 })).toBeVisible()
  await expect(page.getByText('Chúc mừng sinh nhật Demo Hai! 🎂')).toHaveCount(0)
})

test('bấm tên mở trang cá nhân, Nhắn tin mở cuộc trò chuyện riêng', async ({ page }) => {
  const server = await open(page)
  await page.getByRole('article', { name: 'Bài của Demo Hai' }).getByRole('button', { name: 'Demo Hai', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Demo Hai', level: 1 })).toBeVisible()
  await expect(page.getByText('@DEMO002')).toBeVisible()
  await page.getByRole('button', { name: 'Nhắn tin' }).click()
  await expect(page.getByPlaceholder('Nhập tin nhắn')).toBeVisible()
  expect(server.opened).toEqual([['DEMO002']])
  // From the conversation, the name leads back to the wall.
  await page.locator('header').getByRole('button', { name: /^Ảnh đại diện của/ }).click()
  await expect(page.getByRole('heading', { name: 'Demo Hai', level: 1 })).toBeVisible()
})

test('trang của tôi: mở từ menu tài khoản, không có Nhắn tin, xóa được bài người khác viết', async ({ page }) => {
  await open(page)
  await page.getByRole('button', { name: 'Tài khoản của Demo Một' }).click()
  await page.getByRole('menuitem', { name: 'Trang cá nhân' }).click()
  await expect(page.getByRole('heading', { name: 'Demo Một', level: 1 })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Nhắn tin' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Sửa hồ sơ' })).toBeVisible()
  const written = page.getByRole('article', { name: 'Bài của Demo Hai' })
  await expect(written).toContainText('Hai viết cho Một')
  await written.getByRole('button', { name: 'Tùy chọn bài viết' }).click()
  await expect(page.getByRole('menuitem', { name: 'Xóa bài viết' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Chỉnh sửa bài viết' })).toHaveCount(0)
})

test('điện thoại: trang cá nhân không tràn ngang', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await open(page)
  await page.getByRole('button', { name: 'Trang của Demo Hai' }).first().click()
  await expect(page.getByRole('heading', { name: 'Demo Hai', level: 1 })).toBeVisible()
  for (const tab of ['Dòng thời gian', 'Lưu bút', 'Sao', 'Ảnh']) {
    await page.getByRole('tab', { name: tab }).click()
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
  }
})

test('bốn tab khác nhau: Lưu bút chỉ có bài người khác viết, Sao có lời nhắn và không lộ người tặng', async ({ page }) => {
  await open(page)
  await page.getByRole('button', { name: 'Tài khoản của Demo Một' }).click()
  await page.getByRole('menuitem', { name: 'Trang cá nhân' }).click()
  await expect(page.getByRole('heading', { name: 'Demo Một', level: 1 })).toBeVisible()
  await expect(page.getByText(/Vào công ty|Sinh nhật \d/)).toHaveCount(0)
  await page.getByRole('tab', { name: 'Lưu bút' }).click()
  await expect(page.getByRole('article')).toHaveCount(0)
  await page.getByRole('button', { name: 'Mở lưu bút của Demo Hai' }).click() // a note leads to its post
  await expect(page.getByRole('article', { name: 'Bài của Demo Hai' })).toBeVisible()
  await page.getByRole('tab', { name: 'Sao' }).click()
  await expect(page.getByText('Năm nay bạn chưa nhận sao nào')).toBeVisible()
  await page.getByRole('tab', { name: 'Ảnh' }).click()
  await expect(page.getByText('Chưa có ảnh nào', { exact: true })).toBeVisible()

  await page.getByRole('button', { name: 'Demo Hai Ads Google' }).click()
  await expect(page.getByRole('heading', { name: 'Demo Hai', level: 1 })).toBeVisible()
  await page.getByRole('tab', { name: 'Sao' }).click()
  await expect(page.getByText('Làm rất chắc tay')).toBeVisible()
  await expect(page.getByText('Trong đó 7 sao do quản lý cấp')).toBeVisible()
  await expect(page.getByLabel('Tủ quà').getByRole('listitem').first()).toContainText('Tên lửa0')
  await expect(page.getByLabel('Tủ quà').getByRole('listitem').filter({ hasText: 'Trái tim' })).toContainText('1')
  await page.getByRole('button', { name: 'Xem lại Trái tim' }).click() // the gift plays again, and Escape ends it
  await expect(page.getByTestId('gift-effect')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('gift-effect')).toHaveCount(0)
  await expect(page.getByText(/Tặng nhiều nhất/)).toHaveCount(0)
  await page.getByRole('tab', { name: 'Lưu bút' }).click()
  await page.getByRole('button', { name: 'Viết lưu bút', exact: true }).click()
  await expect(page.getByLabel('Nội dung')).toBeFocused()
})
