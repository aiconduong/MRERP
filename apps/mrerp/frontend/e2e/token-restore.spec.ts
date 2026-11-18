import { test, expect } from '@playwright/test'

// ADR-0088: switch back to the token kept by the last rotation. Only fingerprints reach the browser.
function routes(page: import('@playwright/test').Page, state: { previous: boolean; canConfigure: boolean; posts: unknown[]; fingerprint: string }) {
  return page.route('**/api/**', route => {
    const req = route.request(), u = new URL(req.url()), p = u.pathname
    if (p.endsWith('/auth/session/')) return route.fulfill({ json: { authenticated: true, auth_method: 'native', employee_uuid: 'qa', display_name: 'QA', capabilities: [] } })
    if (p.endsWith('/crm/context/')) return route.fulfill({ json: { role: 'ceo', employee_uuid: 'qa', team_uuid: 'edu', teams: [{ uuid: 'edu', name: 'EDU', code: 'EDU' }], write_teams: [{ uuid: 'edu' }], employees: [], history_window: { min: null, max: null, current_month: '2026-11', unrestricted: true } } })
    if (p.endsWith('/webcake/manage/pages/')) return route.fulfill({ json: { count: 0, results: [] } })
    if (p.endsWith('/webcake/manage/')) return route.fulfill({ json: { teams: [{ uuid: 'edu', name: 'EDU', code: 'EDU', pages: 0, unassigned: 0, attention: 0, last_order_at: null, can_configure: true, page_search: '' }], people: [], configurations: [], api_filters: [], unverified_pages: 0 } })
    if (p.endsWith('/campaigns/source/')) return route.fulfill({ json: u.searchParams.get('team')
      ? { team: 'edu', can_refresh: false, source: { fingerprint: state.fingerprint, checked_at: null, configured: true, kind: 'shared', shared_teams: 1 }, accounts: [] }
      : { teams: [{ team: 'edu', configured: true, identity: null, accounts: 0, missing_permission: 0 }] } })
    if (p.endsWith('/facebook/configuration/')) {
      if (req.method() === 'POST') {
        state.posts.push(req.postDataJSON()); state.fingerprint = 'f1f2f3f4'
        return route.fulfill({ json: { configured: true, restored: true, revision: 'f'.repeat(64), source: 'shared', accounts: null } })
      }
      return route.fulfill({ json: { can_configure: state.canConfigure, can_create: state.canConfigure, source: 'shared', shared_teams: 1,
        previous: state.previous ? { fingerprint: state.fingerprint === 'a1b2c3d4' ? 'f1f2f3f4' : 'a1b2c3d4', saved_at: '2026-11-18T07:05:00Z' } : null,
        can_restore: state.previous && state.canConfigure } })
    }
    return route.fulfill({ json: { count: 0, results: [], version: '1' } })
  })
}

test('Manager switches back to the previous token after confirming', async ({ page }) => {
  const state = { previous: true, canConfigure: true, posts: [] as unknown[], fingerprint: 'a1b2c3d4' }
  await routes(page, state)
  await page.goto('/crm/webcake?team=edu&tab=cpqc')
  const panel = page.locator('section.cpqc-source')
  await expect(panel).toContainText('Token trước đó')
  await expect(panel).toContainText('f1f2f3f4')
  await panel.getByRole('button', { name: 'Quay lại token trước' }).click()
  const confirm = panel.getByRole('group', { name: 'Xác nhận quay lại token trước' })
  await panel.screenshot({ path: '../../../tmp/token-restore/panel.png' })
  await expect(confirm).toContainText('Token đang dùng được giữ lại làm token trước')
  await confirm.getByRole('button', { name: 'Xác nhận quay lại' }).click()
  await expect(panel.getByRole('status').filter({ hasText: 'Đã quay lại token trước' })).toBeVisible()
  expect(state.posts).toEqual([{ team: 'edu', action: 'restore' }])
  await expect(panel).toContainText('a1b2c3d4')  // the replaced token is now the previous one
})

test('No previous token or no right: nothing to switch back to', async ({ page }) => {
  const state = { previous: false, canConfigure: true, posts: [] as unknown[], fingerprint: 'a1b2c3d4' }
  await routes(page, state)
  await page.goto('/crm/webcake?team=edu&tab=cpqc')
  const panel = page.locator('section.cpqc-source')
  await expect(panel).toContainText('Token trước đó')
  await expect(panel).toContainText('Chưa có')
  await expect(panel.getByRole('button', { name: 'Quay lại token trước' })).toHaveCount(0)
  state.canConfigure = false; state.previous = true
  await page.reload()
  await expect(panel).toContainText('Token chung')
  await expect(panel).not.toContainText('Token trước đó')
  await expect(panel.getByRole('button', { name: 'Quay lại token trước' })).toHaveCount(0)
})
