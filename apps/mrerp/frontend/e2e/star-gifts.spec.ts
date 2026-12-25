import { expect, test, type Page } from '@playwright/test'

// User 25/12/2026: any number of stars goes out as a gift with an effect; the receiver opens it and never learns who sent it.
test.use({ timezoneId: 'Asia/Ho_Chi_Minh', locale: 'vi-VN', viewport: { width: 1366, height: 900 } })
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

async function open(page: Page, waiting: { uuid: string; amount: number; message: string }[] = []) {
  const given: { recipient_uuid: string; amount: number; message: string }[] = [], read: string[] = []
  await page.route('**/api/**', route => {
    const req = route.request(), path = new URL(req.url()).pathname, json = (body: unknown, status = 200) => route.fulfill({ status, json: body })
    if (path.endsWith('/auth/session/')) return json({ authenticated: true, username: 'demo', display_name: 'Demo Một', employee_code: 'DEMO001', employee_uuid: uid(1), rank: 'staff', capabilities: ['rewards_domain.view_rewards', 'feed_domain.add_post'], profile_confirmed: true })
    const opened = /notifications\/([\w-]+)\/read\/$/.exec(path)
    if (opened) { read.push(opened[1]); return json(null) }
    if (path.endsWith('/dashboard/')) { const left = waiting.filter(g => !read.includes(g.uuid))
      return json({ private: { notifications: left.map(g => ({ uuid: g.uuid, kind: 'reward', title: `Bạn được tặng ${g.amount} sao`, body: g.message, target_type: 'star_gift', target_uuid: uid(500), is_read: false, created_at: new Date().toISOString() })), unread_count: left.length, warnings: [] } }) }
    if (path.endsWith('/rewards/waiting-gifts/')) return json(waiting.filter(g => !read.includes(g.uuid)))
    if (path.endsWith('/rewards/give/')) { given.push(req.postDataJSON()); return json({ uuid: uid(700) }, 201) }
    if (path.endsWith('/rewards/wallet/')) { const balance = 142 - given.reduce((sum, g) => sum + g.amount, 0)
      return json({ wallet: { balance, held: 0, vnd: balance * 1000, monthly: 50, opening: 100, next_on: '2027-01-01', given_this_month: 0 }, receive: { balance, held: 0, vnd: balance * 1000 }, give: { month: '2026-12', monthly: 50, used: 0, remaining: balance }, vnd_per_star: 1000, can_pay: false, sees_payments: false, sent: [], received: [] }) }
    if (path.endsWith('/rewards/give-audience/')) return json([{ uuid: uid(2), employee_code: 'DEMO002', display_name: 'Demo Hai', team_name: 'Demo' }])
    if (path.endsWith('/rewards/star-settings/')) return json({ monthly_give: 50, vnd_per_star: 1000, opening_stars: 100 })
    if (path.endsWith('/rewards/gifts/') || path.endsWith('/rewards/leaderboard/')) return json([])
    if (path.endsWith('/feed/audience-options/')) return json({ employees: [], teams: [] })
    if (path.endsWith('/feed/highlights/')) return json({ birthdays: [], newcomers: [] })
    if (path.endsWith('/avatars/')) return json({ photos: [], removed_reason: '' })
    if (/feed\/walls\//.test(path)) return json({ person: { uuid: uid(1), employee_code: 'DEMO001', display_name: 'Demo Một', job_title: '', team_name: null, stars: 50, working: true, birthday: null }, is_me: true, can_write: true, can_message: false, counts: { wall: 0, own: 0, notes: 0, wishes: 0 }, teammates: [], star_gifts: [{ uuid: uid(800), amount: 50, message: 'Đỉnh quá', created_at: new Date().toISOString() }] })
    if (path.includes('/chat/')) return json([])
    return json({ count: 0, next: null, previous: null, results: [] })
  })
  return { given, read }
}

test('điền số sao tùy ý, quà đổi theo số sao, không vượt số dư ví', async ({ page }) => {
  const server = await open(page)
  await page.goto('/')
  await page.getByRole('button', { name: 'Đánh giá & Đổi thưởng', exact: true }).click()
  await page.locator('.reward-toolbar').getByRole('button', { name: 'Tặng sao' }).click()
  await page.getByLabel('Tìm người nhận').click()
  await page.getByRole('option', { name: /Demo Hai/ }).click()
  const stars = page.getByRole('textbox', { name: 'Số sao' })
  await page.getByRole('radio', { name: 'Vương miện, 20 sao' }).click()
  await expect(stars).toHaveValue('20')
  await stars.fill('143')
  await expect(page.getByText('Ví chỉ còn 142 sao')).toBeVisible()
  await expect(page.getByRole('button', { name: /^Tặng .* cho Demo Hai$/ })).toBeDisabled()
  await stars.fill('')
  await expect(page.getByRole('button', { name: 'Tặng quà cho Demo Hai' })).toBeDisabled()
  await stars.fill('77')
  await expect(page.getByRole('radio', { name: 'Tên lửa, 50 sao' })).toBeChecked()
  await page.getByRole('button', { name: 'Tặng Tên lửa · 77 sao cho Demo Hai' }).click()
  await expect(page.getByTestId('gift-effect')).toContainText('Đã tặng Tên lửa cho Demo Hai')
  expect(server.given).toEqual([expect.objectContaining({ recipient_uuid: uid(2), amount: 77 })])
  await page.keyboard.press('Escape') // ends the effect, keeps the dialog
  await expect(page.getByTestId('gift-effect')).toHaveCount(0)
  await expect(page.getByText('còn 65 sao')).toBeVisible()
})

test('quà tự nổ khi vào ERP, quá 3 món thì phần còn lại chờ bấm mở', async ({ page }) => {
  const server = await open(page, [50, 1, 12, 5].map((amount, i) => ({ uuid: uid(901 + i), amount, message: i ? '' : 'Đỉnh quá' })))
  await page.goto('/')
  const inbox = page.getByRole('region', { name: 'Quà của bạn' }), effect = page.getByTestId('gift-effect')
  for (const name of ['Tên lửa', 'Hoa hồng', 'Hộp quà']) {
    await expect(effect).toContainText(`Bạn được tặng ${name}`)
    await effect.click()
  }
  await expect(effect).toHaveCount(0)
  await expect(inbox).toContainText('Hộp quà · +12 sao')
  expect(server.read).toEqual([uid(901), uid(902), uid(903)])
  await inbox.getByRole('button', { name: 'Mở tiếp (1)' }).click()
  await expect(effect).toContainText('Bạn được tặng Trái tim')
  await page.keyboard.press('Escape')
  await expect.poll(() => server.read).toHaveLength(4)
  await inbox.getByRole('button', { name: 'Xem tủ quà' }).click()
  await expect(page.getByRole('list', { name: 'Tủ quà' })).toBeVisible()
})

test('đang mở ERP mà được tặng thì quà nổ một lần, không cần bấm', async ({ page }) => {
  const waiting: { uuid: string; amount: number; message: string }[] = []
  const server = await open(page, waiting)
  await page.goto('/')
  await expect(page.getByRole('button', { name: 'Đánh giá & Đổi thưởng', exact: true })).toBeVisible()
  await expect(page.getByTestId('gift-effect')).toHaveCount(0)
  waiting.push({ uuid: uid(950), amount: 20, message: 'Cảm ơn' })
  await expect(page.getByTestId('gift-effect')).toContainText('Bạn được tặng Vương miện', { timeout: 13000 })
  await expect(page.getByTestId('gift-effect')).toHaveCount(0, { timeout: 6000 }) // leaves by itself
  await expect(page.getByRole('region', { name: 'Quà của bạn' })).toContainText('Vương miện · +20 sao')
  expect(server.read).toEqual([uid(950)])
})
