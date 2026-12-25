// Báo cáo has three places (ADR 20261225): reports, Check-in, and what the Leader asks of whom.
import { expect, test, type Page } from '@playwright/test'

const P = (n: number, name: string, position: string) => ({ id: `00000000-0000-4000-8000-00000000000${n}`, full_name: name, username: `DEMO${n}`, position })
const an = P(1, 'Demo An', 'Thiết kế'), gg = P(2, 'Demo Ads', 'Ads Google'), lead = P(3, 'Demo Leader', 'Leader'), DAY = '2026-12-25', LINK = 'https://docs.google.com/spreadsheets/d/demo/edit'

async function open(page: Page, as: 'staff' | 'leader', asked = as === 'staff') {
  await page.clock.setFixedTime(new Date(`${DAY}T10:00:00+07:00`))
  const me = as === 'leader' ? lead : an, calls: [string, unknown][] = []
  let sent: object | null = null
  const on: Record<string, Record<string, boolean>> = Object.fromEntries([an, gg].map((p) => [p.id, { checkin: true, day: false, week: false, month: false, role: p === gg }])), sections: Record<string, string[]> = { day: [], week: [], month: [] }
  const settings = () => ({ rows: [an, gg].map((person) => ({ person, role: person === gg ? 'Ads' : null, on: on[person.id] })), sections })
  await page.route('**/api/**', async (r) => {
    const req = r.request(), p = new URL(req.url()).pathname, json = (body: unknown) => r.fulfill({ json: body }), body = req.method() === 'GET' ? null : req.postDataJSON()
    if (body && p.includes('/reports/')) calls.push([p.replace('/api/v1/reports/', ''), body])
    if (p === '/api/v1/auth/session/') return json({ authenticated: true, auth_method: 'native', username: me.username, employee_uuid: me.id, employee_code: me.username, display_name: me.full_name, rank: as, capabilities: [], product_entitlements: ['mrerp'], csrf_token: 'x', csrf_cookie_name: 'csrftoken', profile_confirmed: true })
    if (p.endsWith('/reports/due/')) return json({ count: sent ? 0 : 1, owes: as === 'staff', leads: as === 'leader', reads: false, kinds: [], team_kinds: [], optional: true, duties: [], checkin: { writes: asked, due: asked && !sent }, settings: as === 'leader' })
    if (p.endsWith('/reports/checkin/')) { if (body) sent = { ...body, sent_at: `${DAY}T10:00:00+07:00` }; return json({ date: DAY, state: sent ? 'sent' : 'due', leader: lead, link: body?.link ?? '', text: body?.text ?? '', sent, history: [{ date: DAY, state: sent ? 'sent' : 'due' }] }) }
    if (p.includes('/reports/checkin/team/')) return json({ rows: [{ person: an, state: 'sent', reminded_at: null, sent: { link: LINK, text: 'Xong 5 ảnh', sent_at: `${DAY}T09:00:00+07:00` } }, { person: gg, state: 'due', reminded_at: p.endsWith('remind/') ? `${DAY}T10:00:00+07:00` : null, sent: null }] })
    if (p.endsWith('/settings/duty/')) for (const id of body.ids) on[id][body.duty] = body.on
    if (p.endsWith('/settings/sections/')) sections[body.kind] = body.sections
    if (p.includes('/reports/settings/')) return json(settings())
    if (p.endsWith('/reports/team/')) return json({ due_at: `${DAY}T18:00:00+07:00`, rows: [{ person: an, state: 'sent', asked: true, owed: true, sent_at: `${DAY}T09:00:00+07:00`, withheld: true, reminded_at: null, history: [], report: null }] })
    if (p.startsWith('/api/v1/taskboard/')) return json([])
    return json({ count: 0, next: null, previous: null, results: [] })
  })
  await page.goto('/?workspace=reports')
  const place = (name: string) => page.getByRole('navigation', { name: 'Mục trong Báo cáo' }).getByRole('button', { name }).click()
  return { calls, place }
}
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)

for (const width of [1366, 390]) {
  test(`Check-in của nhân sự ở ${width}px: một link, một ô chữ`, async ({ page }) => {
    await page.setViewportSize({ width, height: 820 }); const { calls, place } = await open(page, 'staff')
    await expect(page.getByText('Leader chưa yêu cầu bạn gửi báo cáo')).toBeVisible(); await expect(page.getByRole('navigation', { name: 'Mục trong Báo cáo' }).getByRole('button')).toHaveText(['Báo cáo', 'Check-in'])
    await place('Check-in'); const link = page.getByRole('textbox', { name: 'Link Sheet' }), send = page.getByRole('button', { name: 'Gửi cho Demo Leader' })
    await link.fill('sheet của tôi'); await page.getByRole('textbox', { name: 'Nội dung Check-in' }).fill('Xong 5 ảnh'); await expect(page.getByRole('alert').filter({ hasText: 'https://' })).toBeVisible(); await expect(send).toBeDisabled()
    await link.fill(LINK); await send.click(); await expect(page.getByRole('heading', { name: 'Đã gửi Check-in hôm nay' })).toBeVisible()
    await expect(page.getByRole('region', { name: 'Check-in của bạn' }).getByRole('link')).toHaveAttribute('href', LINK); await expect(page.getByLabel('Chưa gửi hôm nay')).toHaveCount(0)
    expect(calls).toEqual([['checkin/', { link: LINK, text: 'Xong 5 ảnh' }]]); await fits(page)
  })
  test(`Leader ở ${width}px: xem Check-in, chọn ai phải gửi và đầu mục`, async ({ page }) => {
    await page.setViewportSize({ width, height: 820 }); const { calls, place } = await open(page, 'leader')
    await page.getByRole('region', { name: 'Đã gửi' }).getByRole('button', { name: /Demo An/ }).click(); await expect(page.getByText('Báo cáo này không gửi cho bạn')).toBeVisible()
    await place('Check-in'); await expect(page.getByRole('article', { name: 'Check-in của Demo An' })).toContainText('Xong 5 ảnh'); await page.getByRole('button', { name: 'Nhắc', exact: true }).click(); await expect(page.getByText(/^Đã nhắc 10:00/)).toBeVisible(); await fits(page)
    await place('Cài đặt'); const box = (name: string) => page.getByRole('checkbox', { name })
    await expect(box('Demo An gửi Báo cáo Ads / Test')).toHaveCount(0); await box('Demo An gửi Báo cáo tuần').check(); await expect(box('Cả Team gửi Báo cáo tuần')).toHaveJSProperty('indeterminate', true)
    await box('Cả Team gửi Báo cáo tuần').click(); await expect(box('Demo Ads gửi Báo cáo tuần')).toBeChecked()
    await page.getByRole('button', { name: 'Khó khăn', exact: true }).click(); await page.getByRole('textbox', { name: 'Thêm đầu mục' }).fill('Doanh số'); await page.keyboard.press('Enter'); await page.getByRole('button', { name: 'Đưa Doanh số lên trên' }).click()
    await expect(page.getByRole('list', { name: 'Đầu mục Báo cáo tuần' }).getByRole('listitem').first()).toContainText('Doanh số'); await fits(page)
    expect(calls.filter(([p]) => p.startsWith('settings/')).map(([, b]) => b)).toEqual([{ ids: [an.id], duty: 'week', on: true }, { ids: [an.id, gg.id], duty: 'week', on: true }, { kind: 'week', sections: ['Khó khăn'] }, { kind: 'week', sections: ['Khó khăn', 'Doanh số'] }, { kind: 'week', sections: ['Doanh số', 'Khó khăn'] }])
  })
}

test('Nhân sự chưa được yêu cầu vẫn thấy mục Check-in, không gọi máy chủ', async ({ page }) => {
  const asked: string[] = []; page.on('request', (r) => { if (r.url().includes('/reports/checkin/')) asked.push(r.url()) })
  await page.setViewportSize({ width: 390, height: 820 }); const { place } = await open(page, 'staff', false)
  await place('Check-in'); await expect(page.getByText('Leader chưa yêu cầu bạn Check-in')).toBeVisible(); await expect(page.getByRole('textbox', { name: 'Link Sheet' })).toHaveCount(0)
  expect(asked).toEqual([]); await fits(page)
})
