import { expect, test, type Page } from '@playwright/test'

// ADR-0213: F5 keeps the screen, tab and filters; opening the app anew still goes to "Màn hình khi mở app". The server is mocked.
test.use({ timezoneId: 'Asia/Ho_Chi_Minh', locale: 'vi-VN', viewport: { width: 1366, height: 900 } })

const people = [['me', 'Demo Một'], ['p2', 'Demo Hai']].map(([id, full_name]) => ({ id, full_name, username: id.toUpperCase(), position: 'Ads', department_name: 'Demo' }))
const who = (id: string) => { const p = people.find(x => x.id === id)!; return { user_id: p.id, full_name: p.full_name, username: p.username } }
const task = (id: string, title: string, x: object = {}) => ({ id, title, description: null, status: 'todo', priority: 'normal', due_date: null, created_by: 'me', creator_name: 'Demo Một', group_id: null, type_id: null, custom_fields: {}, steps: [],
  created_at: '2026-12-22T01:00:00Z', updated_at: '2026-12-22T01:00:00Z', comment_count: 0, attachment_count: 0, assignees: [who('me')], is_creator: true, is_assignee: true, awaits_me: false, ...x })
const tasks = [task('a', 'Việc gấp', { priority: 'urgent' }), task('b', 'Việc thường'), task('c', 'Giao Hai', { assignees: [who('me'), who('p2')], priority: 'urgent' })]
const inGroup = [task('g', 'Việc loại một', { group_id: 'g1', type_id: 't1' }), task('h', 'Việc loại hai', { group_id: 'g1', type_id: 't2' })]
const group = { id: 'g1', name: 'Nhóm Demo', icon: '📋', color: '#3b82f6', category: 'work', my_role: 'owner', member_count: 2, task_count: 2 }
const types = [{ id: 't1', name: 'Loại một', icon: '📌', color: '#3b82f6' }, { id: 't2', name: 'Loại hai', icon: '📌', color: '#3b82f6' }]

type State = { start?: string; confirmed?: boolean; out?: boolean; uuid?: string; rank?: string; caps?: string[]; role?: object; groupGone?: boolean; noTasks?: boolean; saved: string[] }
async function mock(page: Page, given: Partial<State> = {}) {
  const s: State = { start: 'clock', saved: [], ...given }
  await page.context().route('**/api/**', async route => {
    const url = new URL(route.request().url()), p = url.pathname, method = route.request().method(), json = (body: unknown, status = 200) => route.fulfill({ status, json: body })
    const date = url.searchParams.get('date') ?? '', kind = url.searchParams.get('kind') ?? ''
    const session = { authenticated: true, auth_method: 'native', username: s.uuid ?? 'me', employee_uuid: s.uuid ?? 'me', employee_code: 'DEMO001', display_name: 'Demo Một', rank: s.rank ?? 'staff', profile_confirmed: true, profile_ready: s.confirmed ?? true, start_screen: s.start, capabilities: s.caps ?? [], product_entitlements: ['mrerp'] }
    if (p.endsWith('/auth/session/')) return json(s.out ? { authenticated: false, auth_method: 'native' } : session)
    if (p.endsWith('/auth/logout/')) { s.out = true; return route.fulfill({ status: 204 }) }
    if (p.endsWith('/auth/login/')) { s.out = false; return json(session) }
    if (p === '/api/v1/taskboard/people/') return json(people)
    if (p === '/api/v1/taskboard/tasks/') return json(s.noTasks ? [] : tasks)
    if (p === '/api/v1/taskboard/groups/') return json(s.groupGone ? [] : [group])
    if (p.startsWith('/api/v1/taskboard/groups/g1/')) return s.groupGone ? json({ detail: 'Không có nhóm' }, 404) : json(p.endsWith('/tasks/') ? inGroup : { ...group, members: [], types })
    if (p.startsWith('/api/v1/taskboard/')) return json([])
    if (p === '/api/v1/reports/due/') return json({ count: 0, owes: true, leads: false, reads: false, ...s.role })
    if (p === '/api/v1/reports/role/team/') return json({ due_at: `${date}T18:00:00+07:00`, rows: [] })
    if (p === '/api/v1/reports/role/') {
      if (method === 'PUT') s.saved.push(date)
      return json({ kind, date, state: 'due', due_at: `${date}T18:00:00+07:00`, sent_at: null, leader: people[1], also: [], text: '', pictures: [], report: null, history: [] })
    }
    if (p === '/api/v1/reports/team/') return json({ due_at: `${date}T18:00:00+07:00`, rows: [] })
    if (p === '/api/v1/reports/mine/') { const period = (k: string) => ({ kind: k, start: date, state: 'due', due_at: `${date}T18:00:00+07:00`, sent_at: null, done: 0, total: 0 })
      return json({ period: period(kind), current: { day: period('day'), week: period('week'), month: period('month') }, history: [], leader: people[1], also: [], work: [], next: [], due_date: date, next_date: date, mode: 'text', text: '', issues: '', files: [], report: null }) }
    if (/feed\/walls\//.test(p)) return json({ person: { uuid: 'p2', employee_code: 'P2', display_name: 'Demo Hai', job_title: 'Ads', team_name: 'Demo', stars: 0, working: true, birthday: null }, is_me: false, can_write: true, can_message: true, counts: { wall: 0, own: 0, notes: 0, wishes: 0 }, star_gifts: [], teammates: [] })
    if (p === '/api/v1/feed/highlights/') return json({ birthdays: [{ employee_uuid: 'p2', display_name: 'Demo Hai', team_name: 'Demo', job_title: 'Ads', day: 25, month: 12, is_today: true }], newcomers: [] })
    if (p === '/api/v1/feed/audience-options/') return json({ employees: [], teams: [] })
    if (p === '/api/v1/people/avatars/') return json({ photos: [], removed_reason: '' })
    if (p === '/api/v1/chat/conversations/') return json([])
    if (p === '/api/v1/feed/posts/') return json({ count: 0, next: null, previous: null, results: [] })
    return json({ detail: 'No fixture' }, 403)
  })
  return s
}
/** Moves only `Date`: page.clock also empties performance.getEntriesByType, which tells F5 from opening anew. */
async function setNow(page: Page, at: string) {
  await page.addInitScript(ms => { const Real = Date; window.Date = class extends Real { constructor(...a: unknown[]) { super(...(a.length ? a : [ms]) as [number]) } static now() { return ms } } as DateConstructor }, new Date(at).getTime())
}
const title = (page: Page) => page.locator('.dx-title')
const menu = (page: Page, name: string) => page.locator('#erp-sidebar').getByRole('button', { name, exact: true }).click()
const side = (page: Page) => page.getByRole('complementary', { name: 'Nhóm tác vụ' })
const cards = (page: Page) => page.getByRole('button', { name: /^Mở task/ })
const names = async (page: Page) => (await cards(page).evaluateAll(l => l.map(x => x.getAttribute('aria-label')!.replace('Mở task ', '')))).sort()
const kept = (page: Page) => page.evaluate(() => Object.keys(sessionStorage).filter(k => k.startsWith('erp-kept:')))

test('Task: F5 giữ màn, phạm vi, tìm kiếm, bộ lọc và kiểu xem; F5 lần hai vẫn giữ', async ({ page }) => {
  await mock(page); await page.goto('/'); await expect(title(page)).toHaveText('Chấm công')
  await menu(page, 'Quản lý Task'); await expect(cards(page)).toHaveCount(3)
  await side(page).getByRole('button', { name: /^Tôi giao/ }).click()
  await page.getByLabel('Tìm task').fill('giao')
  await page.getByRole('button', { name: 'Bộ lọc' }).click()
  const panel = page.getByRole('group', { name: 'Bộ lọc' })
  await panel.getByRole('combobox', { name: 'Người làm' }).click(); await page.getByRole('option', { name: 'Demo Hai' }).click()
  // By keyboard: a mouse pick in these two lists closes the panel first and is lost (there before ADR-0213, reported to QA).
  for (const [list, option] of [['Ưu tiên', 'Khẩn'], ['Sắp xếp', 'Mới tạo trước']]) {
    await panel.getByLabel(list).focus(); await page.keyboard.press('Enter'); const item = page.getByRole('option', { name: option, exact: true })
    await expect(item).toBeVisible(); await item.focus(); await page.keyboard.press('Enter'); await expect(panel.getByLabel(list)).toHaveText(option)
  }
  for (let i = 0; i < 2; i++) {
    await page.reload(); await expect(title(page)).toHaveText('Quản lý Task')
    await expect(side(page).getByRole('button', { name: /^Tôi giao/ })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByLabel('Tìm task')).toHaveValue('giao')
    await expect(cards(page)).toHaveCount(1); expect(await names(page)).toEqual(['Giao Hai'])
  }
  await page.getByRole('button', { name: 'Bộ lọc' }).click()
  await expect(panel.getByRole('combobox', { name: 'Người làm' })).toHaveValue('Demo Hai')
  await expect(panel.getByLabel('Ưu tiên')).toHaveText('Khẩn'); await expect(panel.getByLabel('Sắp xếp')).toHaveText('Mới tạo trước')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Xem danh sách' }).click(); await page.reload()
  await expect(page.getByRole('button', { name: 'Xem bảng' })).toBeVisible()
  // Leaving by the menu and coming back is a fresh start.
  await menu(page, 'Lịch'); await expect(title(page)).toHaveText('Lịch'); await menu(page, 'Quản lý Task')
  await expect(cards(page)).toHaveCount(3); await expect(page.getByLabel('Tìm task')).toHaveValue('')
})

test('Task: F5 giữ nhóm và phân loại; đổi nhóm vẫn bỏ phân loại; nhóm không còn thì về tất cả', async ({ page }) => {
  const s = await mock(page); await page.goto('/?workspace=taskboard')
  await side(page).getByRole('button', { name: /Nhóm Demo/ }).click(); await expect(cards(page)).toHaveCount(2)
  await page.getByRole('button', { name: /Loại một/ }).first().click(); expect(await names(page)).toEqual(['Việc loại một'])
  await page.reload(); await expect(page.getByRole('heading', { name: 'Nhóm Demo' })).toBeVisible()
  await expect(cards(page)).toHaveCount(1); expect(await names(page)).toEqual(['Việc loại một'])
  await side(page).getByRole('button', { name: /^Tất cả/ }).click(); await side(page).getByRole('button', { name: /Nhóm Demo/ }).click()
  await expect(cards(page)).toHaveCount(2)
  s.groupGone = true; await page.reload()
  await expect(page.getByRole('heading', { name: 'Tất cả' })).toBeVisible(); await expect(cards(page)).toHaveCount(3)
  await expect(page.getByText('Không có nhóm')).toHaveCount(0)
})

test('Task: người làm và phân loại đã lưu không còn thì bỏ lọc', async ({ page }) => {
  await mock(page); await page.goto('/?workspace=taskboard'); await expect(cards(page)).toHaveCount(3)
  await page.evaluate(() => { const put = (k: string, v: unknown) => sessionStorage.setItem(`erp-kept:me:${k}`, JSON.stringify(v)); put('task.worker', 'gone'); put('task.type', 'gone'); put('task.priority', 'lạ'); put('task.scope', 'lạ') })
  await page.reload(); await expect(cards(page)).toHaveCount(3)
})

test('mở mới vào màn đã chọn; mở bằng link rồi đổi màn, F5 ở màn đang đứng', async ({ page }) => {
  await mock(page); await page.goto('/?workspace=taskboard'); await expect(title(page)).toHaveText('Quản lý Task')
  await side(page).getByRole('button', { name: /^Tôi giao/ }).click()
  await menu(page, 'Lịch'); await page.reload(); await expect(title(page)).toHaveText('Lịch')
  await page.goto('/'); await expect(title(page)).toHaveText('Chấm công')
  const other = await page.context().newPage(); await other.goto('/'); await expect(title(other)).toHaveText('Chấm công')
  await page.goto('/?workspace=taskboard'); await expect(cards(page)).toHaveCount(3)
})

test('F5 ở trang cá nhân ở lại đúng người, Quay lại về màn trước', async ({ page }) => {
  await mock(page, { start: 'feed' }); await page.goto('/'); await expect(title(page)).toHaveText('Bảng tin')
  await page.getByRole('button', { name: /Demo Hai/ }).first().click(); await expect(title(page)).toHaveText('Trang cá nhân')
  await page.reload(); await expect(title(page)).toHaveText('Trang cá nhân'); await expect(page.getByRole('heading', { name: 'Demo Hai' })).toBeVisible()
  await page.getByRole('button', { name: 'Quay lại' }).click(); await expect(title(page)).toHaveText('Bảng tin')
  await page.evaluate(() => sessionStorage.setItem('erp-kept:me:screen', '{"tab":"wall"}')); await page.reload()
  await expect(title(page)).toHaveText('Bảng tin')
})

test('F5 rồi đăng xuất, đăng nhập lại thì vào màn đã chọn', async ({ page }) => {
  await mock(page); await page.goto('/'); await menu(page, 'Lịch'); await page.reload(); await expect(title(page)).toHaveText('Lịch')
  await page.locator('.dx-user button').first().click(); await page.getByRole('menuitem', { name: 'Đăng xuất' }).or(page.getByRole('button', { name: 'Đăng xuất' })).first().click()
  await expect(title(page)).toHaveCount(0); expect(await kept(page)).toEqual([])
  await page.locator('input[name=username]').fill('me'); await page.locator('input[name=password]').fill('demo-pass'); await page.getByRole('button', { name: 'Đăng nhập MRERP' }).click()
  await expect(title(page)).toHaveText('Chấm công')
})

test('người khác, giá trị lạ, chưa xác nhận hồ sơ và trình duyệt chặn lưu', async ({ page }) => {
  const s = await mock(page); await page.goto('/'); await menu(page, 'Lịch')
  s.uuid = 'other'; await page.reload(); await expect(title(page)).toHaveText('Chấm công')
  await page.waitForLoadState('networkidle') // StrictMode asks for the session twice: the late answer must still be 'other'
  s.uuid = 'me'; await page.evaluate(() => sessionStorage.setItem('erp-kept:me:screen', '{"tab":"khong-co"}')); await page.reload(); await expect(title(page)).toHaveText('Chấm công')
  await page.evaluate(() => sessionStorage.setItem('erp-kept:me:screen', 'hỏng')); await page.reload(); await expect(title(page)).toHaveText('Chấm công')
  await menu(page, 'Lịch'); s.confirmed = false; await page.reload(); await expect(page.getByRole('heading', { name: 'Hoàn tất hồ sơ để dùng app' })).toBeVisible()
  s.confirmed = true
  await page.addInitScript(() => Object.defineProperty(window, 'sessionStorage', { get() { throw new DOMException('blocked', 'SecurityError') } }))
  await page.goto('/'); await expect(title(page)).toHaveText('Chấm công')
  await menu(page, 'Quản lý Task'); await side(page).getByRole('button', { name: /^Tôi giao/ }).click(); await expect(cards(page)).toHaveCount(1)
  await page.reload(); await expect(title(page)).toHaveText('Chấm công')
})

for (const [key, name] of [['admin', 'Quản trị'], ['payroll', 'Bảng lương'], ['clockreview', 'Quản lý chấm công'], ['recruitment', 'Tuyển dụng'], ['rewards', 'Đánh giá & Đổi thưởng']]) test(`F5 ở màn không còn quyền (${name}) không trắng trang`, async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message))
  await mock(page); await page.goto('/'); await expect(title(page)).toHaveText('Chấm công')
  await page.evaluate(k => sessionStorage.setItem('erp-kept:me:screen', JSON.stringify({ tab: k })), key)
  await page.reload(); await expect(title(page)).toHaveText(name)
  await expect(page.locator('main.workspace')).not.toBeEmpty(); await page.waitForTimeout(300)
  await expect(page.locator('#erp-sidebar')).toBeVisible(); expect(errors).toEqual([])
})

const both = { kinds: ['ads', 'test'], optional: true, reads: true }
test('Báo cáo: F5 giữ tab, kỳ và người xem; kỳ hiện tại không lưu', async ({ page }) => {
  await setNow(page, '2026-12-25T10:00:00+07:00'); await mock(page, { role: both }); await page.goto('/?workspace=reports')
  const group = page.getByRole('radiogroup', { name: 'Nhóm báo cáo' }).or(page.getByRole('tablist', { name: 'Nhóm báo cáo' })).or(page.getByRole('group', { name: 'Nhóm báo cáo' }))
  await group.getByText('Báo cáo khác').click(); await page.getByText('Gửi cho tôi', { exact: true }).click()
  await page.getByText('Tuần', { exact: true }).click()
  expect((await kept(page)).sort()).toEqual(['erp-kept:me:reports.kind', 'erp-kept:me:reports.tab', 'erp-kept:me:reports.view', 'erp-kept:me:screen'])
  await page.getByRole('button', { name: 'Kỳ trước' }).click(); await expect(page.getByText('14/12 – 20/12/2026')).toBeVisible()
  await page.reload(); await expect(title(page)).toHaveText('Báo cáo'); await expect(page.getByText('14/12 – 20/12/2026')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Kỳ sau' })).toBeEnabled()
  // Back at the current week, F5 one week later opens the new week, not this one.
  await page.getByRole('button', { name: 'Kỳ sau' }).click(); await expect(page.getByText('21/12 – 27/12/2026')).toBeVisible()
  await setNow(page, '2026-12-28T08:00:00+07:00'); await page.reload(); await expect(page.getByText('28/12 – 03/01/2027')).toBeVisible()
})

test('Báo cáo Ads: F5 giữ ngày cũ; mở qua nửa đêm rồi F5 thì sang ngày mới, chữ lưu vào ngày mới', async ({ page }) => {
  await setNow(page, '2026-12-25T23:50:00+07:00'); const s = await mock(page, { role: both }); await page.goto('/?workspace=reports')
  // The day being read is the ringed one of the week strip.
  const on = page.locator('nav[aria-label="Chọn ngày"] [aria-current="date"]'), pick = (d: string) => page.getByRole('navigation', { name: 'Chọn ngày' }).getByRole('button', { name: new RegExp(d) }).click()
  await expect(on).toHaveAccessibleName(/Thứ sáu, 25\/12\/2026/)
  await pick('24/12/2026'); await page.reload(); await expect(on).toHaveAccessibleName(/Thứ năm, 24\/12\/2026/)
  await page.getByText('Báo cáo Test', { exact: true }).click(); await expect(on).toHaveAccessibleName(/Thứ sáu, 25\/12\/2026/)
  await page.getByText('Báo cáo Ads', { exact: true }).click(); await expect(on).toHaveAccessibleName(/Thứ sáu, 25\/12\/2026/)
  await pick('24/12/2026'); await pick('25/12/2026')
  await setNow(page, '2026-12-26T00:10:00+07:00'); await page.reload(); await expect(on).toHaveAccessibleName(/Thứ bảy, 26\/12\/2026/)
  await page.locator('textarea').first().fill('Việc ngày mới'); await expect.poll(() => s.saved).toEqual(['2026-12-26'])
})

test('Báo cáo: lựa chọn đã lưu mà không còn hợp với người này thì về mặc định', async ({ page }) => {
  await mock(page); await page.goto('/?workspace=reports'); await expect(title(page)).toHaveText('Báo cáo')
  await page.evaluate(() => { const put = (k: string, v: unknown) => sessionStorage.setItem(`erp-kept:me:${k}`, JSON.stringify(v)); put('reports.view', 'team'); put('reports.tab', 'ads'); put('reports.start', '2026-02-31'); put('reports.kind', 'year') })
  const teamCalls: string[] = []; page.on('request', r => { if (/reports\/(team|role)\//.test(r.url())) teamCalls.push(r.url()) })
  await page.reload(); await expect(page.getByRole('heading', { name: 'Bạn chưa gửi báo cáo hôm nay' })).toBeVisible()
  expect(teamCalls).toEqual([])
})

test('a tab opened before a release: the missing screen file brings the page back by itself, never a blank page', async ({ page }) => {
  let missing = 1, loads = 0
  await mock(page, { start: 'feed' })
  await page.route(/\/ChatWorkspace[^/]*\.(tsx|js)(\?|$)/, route => missing-- > 0 ? route.fulfill({ status: 404 }) : route.continue())
  page.on('load', () => { loads++ })
  await page.goto('/'); const menu = page.getByRole('button', { name: 'Tin nhắn', exact: true }).first()
  await menu.click()
  await expect(page.getByRole('button', { name: 'Tin mới' })).toBeVisible(); expect(loads).toBe(2)
  // still missing right after a reload: a button to press, no loop
  missing = 9; await page.reload()
  await expect(page.getByRole('alert').getByText('Chưa mở được màn này')).toBeVisible(); await page.waitForTimeout(700); expect(loads).toBe(3)
  await expect(menu).toBeVisible()
  missing = 0; await page.getByRole('button', { name: 'Tải lại' }).click(); await expect(page.getByRole('button', { name: 'Tin mới' })).toBeVisible()
})
