import { test, expect } from '@playwright/test'

test('Snapshots poll, keep last result on error, manual refresh and permission revocation', async ({ page }) => {
  let version = 1, fail = false, deny = false, liveCalls = 0, snapshotCalls = 0
  const row = (n: number) => ({ employee_uuid: 'one', employee_code: 'DEMO001', display_name: `Nhân sự ${n}`, rank: 1, sales: '100', ad_cost: '20', profit: '80', ratio: '20', complete: true, teams: [{ team_uuid: 'a', team_name: 'Team A', sales: '100', ad_cost: '20' }] })
  await page.clock.install()
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/v1/auth/session/') return route.fulfill({ json: { authenticated: true, employee_uuid: 'one', display_name: 'Demo', capabilities: ['rewards_domain.view_rewards'] } })
    if (path === '/api/v1/rewards/ranking-snapshot/') {
      snapshotCalls++
      if (deny) return route.fulfill({ status: 403, json: { detail: 'Không có quyền.' } })
      if (fail) return route.fulfill({ status: 503, json: { detail: 'Mất kết nối.' } })
      return route.fulfill({ json: { data: { results: [row(version)] }, revision: version, updated_at: `2026-10-23T01:00:0${version}Z`, pending: false, stale: false } })
    }
    if (path === '/api/v1/crm/rewards-leaderboard/') { liveCalls++; return route.fulfill({ json: { results: [row(8)] } }) }
    if (path === '/api/v1/rewards/gifts/') return route.fulfill({ json: [] })
    if (path === '/api/v1/rewards/stars/me/') return route.fulfill({ json: { balance: 0, held: 0 } })
    if (path === '/api/v1/rewards/redemptions/' || path === '/api/v1/rewards/allowances/') return route.fulfill({ json: { results: [], teams: [], allowances: [] } })
    return route.fulfill({ status: 503, json: { detail: 'Ngoài phạm vi fixture.' } })
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Đánh giá & Đổi thưởng', exact: true }).click()
  await page.getByRole('navigation', { name: 'Đánh giá và Đổi thưởng' }).getByRole('button', { name: 'Bảng xếp hạng' }).click()
  await expect(page.getByLabel('Nguồn', { exact: true })).toHaveValue('facebook_sheet')
  await expect(page.getByRole('rowheader', { name: 'Nhân sự 1 DEMO001' })).toBeVisible()
  expect(liveCalls).toBe(0)
  version = 2
  await page.clock.fastForward(30_100)
  await expect(page.getByRole('rowheader', { name: 'Nhân sự 2 DEMO001' })).toBeVisible()
  fail = true
  await page.clock.fastForward(30_100)
  await expect(page.getByRole('alert')).toContainText('Mất kết nối')
  await expect(page.getByRole('rowheader', { name: 'Nhân sự 2 DEMO001' })).toBeVisible()
  fail = false
  await page.getByRole('button', { name: 'Làm mới' }).click()
  await expect(page.getByRole('rowheader', { name: 'Nhân sự 8 DEMO001' })).toBeVisible()
  await page.clock.fastForward(30_100)
  await expect.poll(() => snapshotCalls).toBeGreaterThanOrEqual(4)
  await expect(page.getByRole('rowheader', { name: 'Nhân sự 8 DEMO001' })).toBeVisible()
  version = 3
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(page.getByRole('rowheader', { name: 'Nhân sự 3 DEMO001' })).toBeVisible()
  deny = true
  await page.clock.fastForward(30_100)
  await expect(page.getByRole('alert')).toContainText('Không có quyền')
  await expect(page.getByRole('rowheader')).toHaveCount(0)
  expect(liveCalls).toBe(1)
})
