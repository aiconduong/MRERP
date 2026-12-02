import { test, expect } from '@playwright/test'
import fs from 'node:fs'

test('Test ranking: all teams, month, pending, failure isolation and retry', async ({ page }) => {
  let fail = false
  const months: string[] = []
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url()), path = url.pathname
    if (path === '/api/v1/auth/session/') return route.fulfill({ json: { authenticated: true, employee_uuid: 'demo', employee_code: 'DEMO001', display_name: 'Nhân sự mẫu', capabilities: ['rewards_domain.view_rewards'] } })
    if (path === '/api/v1/rewards/gifts/') return route.fulfill({ json: [] })
    if (path === '/api/v1/rewards/redemptions/') return route.fulfill({ json: { results: [], next: null } })
    if (path === '/api/v1/rewards/stars/me/') return route.fulfill({ json: { balance: 12, held: 0, ledger: [] } })
    if (path === '/api/v1/rewards/allowances/') return route.fulfill({ json: { teams: [], allowances: [] } })
    if (path === '/api/v1/rewards/ranking-snapshot/') return route.fulfill({ json: { data: null, revision: 0, updated_at: null, pending: false, stale: false } })
    if (path === '/api/v1/crm/rewards-leaderboard/') return route.fulfill({ json: { results: [] } })
    if (path === '/api/v1/rewards/test-leaderboard/') {
      months.push(url.searchParams.get('month') || '')
      return route.fulfill(fail ? { status: 503, json: { detail: 'Không tải được bảng Test từ MREKANBAN.' } } : { json: { configured: true, total_wins: 4, pending_count: 1, updated_at: '2026-10-23T00:00:00Z', results: [
        { employee_uuid: 'one', employee_code: 'DEMO001', display_name: 'Nhân sự mẫu A', rank: 1, win_count: 2, teams: [{ team_uuid: 'a', team_name: 'Team A', win_count: 1 }, { team_uuid: 'b', team_name: 'Team B', win_count: 1 }] },
        { employee_uuid: 'two', employee_code: 'DEMO002', display_name: 'Nhân sự mẫu B', rank: 1, win_count: 2, teams: [{ team_uuid: 'c', team_name: 'Team C', win_count: 2 }] },
      ] } })
    }
    return route.fulfill({ status: 403, json: { detail: 'Ngoài phạm vi fixture' } })
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Đánh giá & Đổi thưởng', exact: true }).click()
  const nav = page.getByRole('navigation', { name: 'Đánh giá và Đổi thưởng' })
  await expect(nav.getByRole('button')).toHaveCount(2)
  await nav.getByRole('button', { name: 'Bảng xếp hạng' }).click()
  await page.getByRole('button', { name: 'Test', exact: true }).click()
  await expect(page.getByText('Cần xác nhận: 1 mã')).toBeVisible()
  await expect(page.getByRole('rowheader', { name: 'Nhân sự mẫu A DEMO001' })).toBeVisible()
  await page.getByLabel('Tháng', { exact: true }).fill('2026-09')
  await expect.poll(() => months.includes('2026-09')).toBeTruthy()
  fs.mkdirSync('.impeccable/review', { recursive: true })
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await page.screenshot({ path: `.impeccable/review/test-ranking-${width}.png`, fullPage: true })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
  }
  fail = true
  await page.getByRole('button', { name: 'Làm mới' }).click()
  await expect(page.getByRole('alert')).toContainText('Không tải được bảng Test')
  await page.getByRole('button', { name: 'Ads', exact: true }).click()
  await expect(page.getByText('Chưa có dữ liệu Ads trong tháng này.')).toBeVisible()
  await page.getByRole('button', { name: 'Test', exact: true }).click()
  await expect(page.getByRole('alert')).toBeVisible()
  fail = false
  await page.getByRole('button', { name: 'Thử lại' }).click()
  await expect(page.getByText('Cần xác nhận: 1 mã')).toBeVisible()
  await nav.getByRole('button', { name: 'Đổi thưởng', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Lịch sử sao', exact: true })).toBeVisible()
})
