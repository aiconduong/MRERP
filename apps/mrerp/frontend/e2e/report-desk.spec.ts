// The day / week / month report of someone who writes neither Ads nor Test: status line, period strip, numbered steps, recipients.
import { expect, test, type Page } from '@playwright/test'

const P = (n: number, name: string, position: string) => ({ id: `00000000-0000-4000-8000-00000000000${n}`, full_name: name, username: `DEMO${n}`, position })
const me = P(1, 'Demo Một', 'Thiết kế'), lead = P(2, 'Demo Leader', 'Leader'), boss = P(3, 'Demo Sếp', 'CEO')
type Paper = { text: string; also: typeof me[]; lead: boolean; report: object | null }

async function open(page: Page) {
  await page.clock.setFixedTime(new Date('2026-12-25T10:00:00+07:00'))
  const papers: Record<string, Paper> = {}, sent: string[] = []
  await page.route('**/api/**', async r => {
    const req = r.request(), u = new URL(req.url()), p = u.pathname, json = (body: unknown) => r.fulfill({ json: body })
    const kind = u.searchParams.get('kind') ?? 'day', date = u.searchParams.get('date') ?? '', key = `${kind}|${date}`, x = papers[key] ??= { text: '', also: [], lead: true, report: null }
    if (p === '/api/v1/auth/session/') return json({ authenticated: true, auth_method: 'native', username: me.username, employee_uuid: me.id, employee_code: me.username, display_name: me.full_name, rank: 'staff', capabilities: [], product_entitlements: ['mrerp'], csrf_token: 'x', csrf_cookie_name: 'csrftoken', profile_confirmed: true })
    if (p === '/api/v1/reports/due/') return json({ count: 0, owes: true, leads: false, reads: false, kinds: [], team_kinds: [], optional: true })
    if (p.startsWith('/api/v1/reports/mine/')) {
      if (req.method() === 'PUT') { const b = req.postDataJSON(); if (b.text !== undefined) x.text = b.text; if (b.to_leader !== undefined) x.lead = b.to_leader; if (b.also) x.also = [me, lead, boss].filter(q => b.also.includes(q.id)) }
      if (p.endsWith('/send/')) { sent.push(key); x.report = { mode: 'text', text: x.text, tasks: [], next: [], issues: '', files: [], sent_at: '2026-12-25T10:00:00+07:00' } }
      const period = (k: string, start: string) => ({ kind: k, start, state: papers[`${k}|${start}`]?.report ? 'sent' : 'none', due_at: `${start}T18:00:00+07:00`, sent_at: papers[`${k}|${start}`]?.report ? '2026-12-25T10:00:00+07:00' : null, done: 0, total: 0 })
      return json({ period: period(kind, date), current: { day: period('day', '2026-12-25'), week: period('week', '2026-12-21'), month: period('month', '2026-12-01') }, history: [], leader: lead, to_leader: x.lead, must: [], also: x.also, work: [], next: [], due_date: '2026-12-25', next_date: '2026-12-28', mode: 'text', text: x.text, issues: '', files: [], report: x.report })
    }
    if (p === '/api/v1/taskboard/people/') return json([lead, boss])
    if (p.startsWith('/api/v1/taskboard/')) return json([])
    return json({ count: 0, next: null, previous: null, results: [] })
  })
  await page.goto('/?workspace=reports')
  return sent
}

for (const [name, width] of [['máy tính', 1366], ['điện thoại', 390]] as const) test(`Báo cáo tuần trên ${name}: viết, thêm người nhận, gửi, sửa, chọn tuần trước`, async ({ page }) => {
  await page.setViewportSize({ width, height: 820 })
  const sent = await open(page), head = page.getByRole('region', { name: 'Tình hình báo cáo' }).getByRole('heading')
  await expect(head).toHaveText('Bạn chưa gửi báo cáo hôm nay')
  await page.getByText('Tuần', { exact: true }).first().click(); await expect(head).toHaveText('Bạn chưa gửi báo cáo tuần này')
  await expect(page.getByRole('button', { name: 'Gửi cho 1 người' })).toBeDisabled()
  await page.getByLabel('Tuần này bạn đã làm gì?').fill('Xong 5 ảnh')
  await page.getByRole('button', { name: 'Thêm người' }).click(); await page.getByRole('combobox').first().fill('Sếp'); await page.getByRole('option').first().click()
  // Anybody can be taken out, the Leader too, and put back; nobody left means nothing to send to.
  await page.getByRole('button', { name: 'Bỏ Demo Leader' }).click(); await expect(page.getByRole('button', { name: 'Gửi cho 1 người' })).toBeEnabled()
  await page.getByRole('button', { name: 'Bỏ Demo Sếp' }).click(); await expect(page.getByRole('button', { name: 'Chưa chọn người nhận' })).toBeDisabled()
  for (const who of ['Leader', 'Sếp']) { await page.getByRole('button', { name: 'Thêm người' }).click(); await page.getByRole('combobox').first().fill(who); await page.getByRole('option').first().click() }
  await page.getByRole('button', { name: 'Gửi cho 2 người' }).click(); await expect(head).toHaveText('Đã gửi báo cáo tuần này')
  const mine = page.getByRole('region', { name: 'Báo cáo của bạn' }); await expect(mine).toContainText('Xong 5 ảnh'); await expect(mine.getByRole('list', { name: 'Người nhận' })).toContainText('Demo Sếp')
  await page.getByRole('button', { name: 'Sửa', exact: true }).click(); await expect(page.getByRole('button', { name: /^Gửi lại/ })).toBeDisabled()
  await page.getByLabel('Tuần này bạn đã làm gì?').fill('Xong 6 ảnh'); await expect(head).toHaveText('Báo cáo tuần này có thay đổi chưa gửi lại')
  await page.getByRole('button', { name: 'Gửi lại cho 2 người' }).click(); await expect(mine).toContainText('Xong 6 ảnh')
  await page.getByRole('navigation', { name: 'Chọn tuần' }).getByRole('button', { name: /14\/12/ }).click(); await expect(head).toHaveText('Bạn chưa gửi báo cáo tuần 14/12 – 20/12/2026')
  await expect(page.getByRole('button', { name: 'Gửi bù cho 1 người' })).toBeVisible()
  expect(sent).toEqual(['week|2026-12-21', 'week|2026-12-21'])
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
})
