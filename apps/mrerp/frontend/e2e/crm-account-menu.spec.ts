import { test, expect } from '@playwright/test'

// User 04/12/2026 (screenshots): on Báo cáo chi phí the CRM account button read "AdministratorCEO", and its menu slid
// under the report toolbar so "Hồ sơ của tôi" was covered. Name and role stack; both top-bar menus sit above the page.
test.use({ storageState: { cookies: [], origins: [] } })
const T = '00000000-0000-0000-0000-0000000000aa'

test('the CRM account button stacks name and role, and its menus are not covered by the report toolbar', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 800 })
  await page.route('**/api/**', route => {
    const p = new URL(route.request().url()).pathname
    if (p.endsWith('/auth/session/')) return route.fulfill({ json: { authenticated: true, username: 'admin', display_name: 'Administrator', employee_code: 'AD', capabilities: [], product_entitlements: [] } })
    if (p.endsWith('/crm/context/')) return route.fulfill({ json: { role: 'ceo', employee_uuid: 'x', display_name: 'Administrator', team_uuid: T, team_read_access: true, teams: [{ uuid: T, code: 'EDU', name: 'EDU' }], employees: [], performance_employees: [], report_employees: [] } })
    if (p.endsWith('/freshness/') || p.endsWith('/webcake-version/') || p.endsWith('/webcake/version/')) return route.fulfill({ json: { version: '1' } })
    if (p.endsWith('/reports/')) return route.fulfill({ json: { source: 'cpqc', metrics: {}, definitions: '', groups: { employee_uuid: [], employee_date: [], date: [] } } })
    return route.fulfill({ json: {} })
  })
  await page.goto(`/crm/reports?tab=sales&team=${T}`)
  // Dreams shell (local branch): Báo cáo opens with the menu folded to icons; unfold it so the name and role show.
  const unfold = page.getByRole('button', { name: 'Mở rộng menu CRM' })
  if (await unfold.isVisible()) await unfold.click()
  const account = page.getByRole('button', { name: /Tài khoản của Administrator/ })
  const [name, role] = await Promise.all([account.locator('strong').boundingBox(), account.locator('small').boundingBox()])
  expect(role!.y).toBeGreaterThanOrEqual(name!.y + name!.height - 1)          // role on its own line, not "AdministratorCEO"
  const settled = (selector: string) => page.locator(selector).evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)))
  const uncovered = async (selector: string) => page.evaluate(sel => [...document.querySelectorAll(`${sel} [role=menuitem], ${sel} button, ${sel} label`)].every(item => {
    const r = item.getBoundingClientRect(); const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    return !!hit && (item === hit || item.contains(hit) || !!hit.closest(sel))
  }), selector)
  await account.click()
  await expect(page.getByRole('menuitem', { name: 'Hồ sơ của tôi' })).toBeVisible()
  await settled('#user-popover')
  expect(await uncovered('#user-popover')).toBe(true)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Cài đặt' }).click()
  await settled('#settings-popover')
  expect(await uncovered('#settings-popover')).toBe(true)
})
