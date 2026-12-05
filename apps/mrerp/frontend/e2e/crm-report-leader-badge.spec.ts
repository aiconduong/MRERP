import { test, expect, type Page } from '@playwright/test'
import fs from 'node:fs'

// User 04/12/2026: "hãy làm tất cả leader có icon LEADER … các leader xuất hiện trong bảng báo cáo chi phí đều có icon".
// A Leader is whoever ERP ranks Leader (Ngô Thế Anh of EDU, Vương Đình Tâm of Trend Ads…). The badge shows in both
// views, also for an Ads viewer whose context lists only themselves in `employees`.
test.use({ storageState: { cookies: [], origins: [] } })

const T = '00000000-0000-0000-0000-0000000000aa'
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`
const person = (n: number, name: string, rank: string) => ({ uuid: id(n), code: `MRE${n}`, erp_code: `MRE${n}`, tab_label: `P${n}`, name, team_uuid: T, job_title: 'Ads Facebook', rank })
const people = [person(1, 'Ngô Thế Anh', 'leader'), person(2, 'Người BINH', 'staff'), person(3, 'Người CUC', 'staff')]
const days = Array.from({ length: 30 }, (_, i) => `2026-11-${String(i + 1).padStart(2, '0')}`)
const cell = (key: string, date?: string, n = 1) => ({ key, ...(date ? { date } : {}), count: 10 * n, value: `${10_000_000 * n}.00`, ad_cost: `${2_500_000 * n}.00`, ratio_applicable: true })
const report = (sheet: boolean) => ({
  source: sheet ? 'facebook_sheet' : 'cpqc', metrics: cell('', undefined, 90), definitions: '',
  groups: {
    employee_uuid: people.map(p => ({ ...cell(sheet ? `${T}/${p.uuid}` : p.uuid, undefined, 30), name: p.name, employee_uuid: p.uuid, employee_code: p.code })),
    employee_date: people.flatMap(p => days.map(d => cell(sheet ? `${T}/${p.uuid}` : p.uuid, d))),
    date: days.map(d => cell(d, undefined, 3)),
  },
})

async function open(page: Page, role: 'leader' | 'ads', sheet: boolean) {
  const viewer = role === 'ads' ? id(3) : id(1)
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/auth/session/')) return route.fulfill({ json: { authenticated: true, username: 'qa', capabilities: [], product_entitlements: [] } })
    if (path.endsWith('/crm/context/')) return route.fulfill({ json: { role, employee_uuid: viewer, team_uuid: T, team_read_access: true, teams: [{ uuid: T, code: 'EDU', name: 'EDU' }],
      employees: role === 'ads' ? people.filter(p => p.uuid === viewer) : people, performance_employees: people, report_employees: role === 'ads' ? [] : people } })
    if (path.endsWith('/freshness/') || path.endsWith('/webcake-version/') || path.endsWith('/webcake/version/')) return route.fulfill({ json: { version: '1' } })
    if (path.endsWith('/reports/')) return route.fulfill({ json: report(sheet) })
    return route.fulfill({ json: {} })
  })
  await page.goto(`/crm/reports?tab=sales&team=${T}&from=2026-11-01&to=2026-11-30`)
}

for (const [role, sheet] of [['leader', true], ['leader', false], ['ads', false]] as const) {
  test(`only the Leader row has the LEADER badge, both views (${role}, ${sheet ? 'Sheet' : 'CRM'})`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await open(page, role, sheet)
    const table = page.getByRole('region', { name: 'Bảng tình trạng nhân sự' })
    await expect(table.locator('tbody tr')).toHaveCount(4)
    await expect(table.locator('.leader-badge')).toHaveCount(1)
    await expect(table.locator('tbody tr', { hasText: 'Ngô Thế Anh' }).locator('.leader-badge')).toHaveText('LEADER')
    await expect(table.locator('tbody tr', { hasText: 'Người BINH' }).locator('.leader-badge')).toHaveCount(0)
    if (role === 'leader' && sheet) {
      fs.mkdirSync('.impeccable/review', { recursive: true })
      await table.locator('tbody tr', { hasText: 'Ngô Thế Anh' }).locator('th').screenshot({ path: '.impeccable/review/leader-badge-new.png' })
    }
    await page.getByRole('group', { name: 'Kiểu xem' }).getByRole('button', { name: 'Cũ' }).click()
    const ledger = page.locator('.ads-ledger')
    await expect(ledger).toBeVisible()
    await expect(ledger.locator('.leader-badge')).toHaveCount(1)
    await expect(ledger.locator('tbody', { hasText: 'Ngô Thế Anh' }).locator('.leader-badge')).toBeVisible()
    if (role === 'leader' && sheet) await ledger.locator('tbody', { hasText: 'Ngô Thế Anh' }).locator('th.ads-person').screenshot({ path: '.impeccable/review/leader-badge-old.png' })
  })
}
