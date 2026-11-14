import { test, expect } from '@playwright/test'
import { generateKeyPairSync } from 'node:crypto'

// ADR-0080 phase 2a on the exact release bundle (served from tmp); API mocked.
const publicKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ type: 'spki', format: 'der' }).toString('base64')

test('production bundle: Leader moves the Team to its own token', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message))
  const posts: unknown[] = []
  let own = false
  await page.route('**/api/**', route => {
    const req = route.request(), u = new URL(req.url()), p = u.pathname
    if (p.endsWith('/auth/session/')) return route.fulfill({ json: { authenticated: true, auth_method: 'native', employee_uuid: 'qa', display_name: 'QA', capabilities: [] } })
    if (p.endsWith('/crm/context/')) return route.fulfill({ json: { role: 'leader', employee_uuid: 'qa', team_uuid: 'edu', team_read_access: true, teams: [{ uuid: 'edu', name: 'EDU', code: 'EDU' }], write_teams: [{ uuid: 'edu' }], employees: [], history_window: { min: null, max: null, current_month: '2026-11', unrestricted: true } } })
    if (p.endsWith('/webcake/manage/pages/')) return route.fulfill({ json: { count: 0, results: [] } })
    if (p.endsWith('/webcake/manage/')) return route.fulfill({ json: { teams: [{ uuid: 'edu', name: 'EDU', code: 'EDU', pages: 0, unassigned: 0, attention: 0, last_order_at: null, can_configure: true, page_search: '' }], people: [], configurations: [], api_filters: [], unverified_pages: 0 } })
    if (p.endsWith('/campaigns/source/')) return route.fulfill({ json: u.searchParams.get('team')
      ? { team: 'edu', can_refresh: true, source: { fingerprint: own ? 'e5f6a7b8' : 'a1b2c3d4', checked_at: null, configured: true, kind: own ? 'own' : 'shared', shared_teams: own ? 1 : 3 }, accounts: [] }
      : { teams: [{ team: 'edu', configured: true, identity: null, accounts: 0, missing_permission: 0 }] } })
    if (p.endsWith('/facebook/configuration/')) {
      if (req.method() === 'POST') {
        const body = req.postDataJSON(); posts.push(body)
        if (body.action === 'challenge') return route.fulfill({ json: { nonce: 'n'.repeat(43), revision: 'c'.repeat(64), public_key: publicKey, expires_in: 300, actor: 'qa', source: 'team-0123456789ab' } })
        own = true; return route.fulfill({ json: { configured: true, revision: 'd'.repeat(64), source: 'own', accounts: { added: 1, removed: 0, kept: 0 } } })
      }
      return route.fulfill({ json: own ? { can_configure: true, can_create: false, source: 'own', shared_teams: 1 } : { can_configure: false, can_create: true, source: 'shared', shared_teams: 3 } })
    }
    return route.fulfill({ json: { count: 0, results: [], version: '1' } })
  })
  await page.goto('/crm/webcake?team=edu&tab=cpqc')
  const panel = page.locator('section.cpqc-source')
  await expect(panel).toContainText('Token chung · 3 Team')
  await expect(panel.getByRole('button', { name: 'Đổi token' })).toHaveCount(0)
  await panel.getByRole('button', { name: 'Dùng token riêng cho Team' }).click()
  const fake = 'FAKE_QA_TEAM_TOKEN_' + 'y'.repeat(24)
  await panel.getByLabel('Token riêng cho Team').fill(fake)
  await panel.getByRole('button', { name: 'Kiểm tra & lưu token' }).click()
  await expect(panel).toContainText('Token riêng của Team')
  await expect(panel.getByRole('button', { name: 'Đổi token' })).toBeVisible()
  expect(posts.map(b => (b as { action: string }).action)).toEqual(['challenge', 'rotate'])
  expect(JSON.stringify(posts)).not.toContain(fake)
  expect(errors).toEqual([])
})
