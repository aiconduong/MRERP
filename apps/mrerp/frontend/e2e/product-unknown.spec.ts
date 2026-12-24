import { test, expect } from '@playwright/test'
import { pickOption } from './helpers/dropdown'

// "Chưa xác định sản phẩm": accounting sees which product each amount carries and why, and the groups reconcile.
const team = '00000000-0000-0000-0000-000000000001', employee = '00000000-0000-0000-0000-000000000002', product = '00000000-0000-0000-0000-000000000003'
const metrics = { count: 3, value: '900000', ad_cost: '150000', ratio_applicable: false }
const rows = [{ key: `${team}/${product}`, employee_uuid: product, team_uuid: team, name: 'PHONG THỦY NHÀ Ở', employee_code: '', count: 1, value: '450000', ad_cost: '100000', ratio_applicable: false },
  { key: `${team}/unknown`, employee_uuid: 'unknown', team_uuid: team, name: 'Chưa xác định sản phẩm', employee_code: '', count: 2, value: '450000', ad_cost: '50000', ratio_applicable: false }]
const breakdown = (assigned: boolean) => ({
  team, from: '2026-11-01', to: '2026-11-30', report: { count: 2, value: '450000', gross: '500000', ad_cost: '50000' },
  sales: { count: 2, amount: '450000', gross: '500000', matches: true, groups: [
    { raw: 'Combo 2 sách', reason_code: 'multiple_selections', reason: 'Khách chọn nhiều gói', assignable: false, count: 1, amount: '225000', gross: '250000',
      rows: [{ kind: 'order', label: 'WC-48410', detail: 'English Kids', employee: 'THAOTV', date: '2026-11-07', amount: '225000', gross: '250000' }] },
    { raw: 'PHONG THUY CHO NHA O', reason_code: 'explicit_product_unmapped', reason: 'Tên sản phẩm chưa có trong danh mục', assignable: true, count: 1, amount: '225000', gross: '250000',
      rows: [{ kind: 'order', label: 'WC-48213', detail: 'Feng Shui', employee: 'LINHTX', date: '2026-11-03', amount: '225000', gross: '250000' }] }].filter(g => !assigned || g.assignable === false) },
  costs: { count: 1, amount: '50000', matches: true, groups: [
    { raw: '', reason_code: 'invalid_campaign_format', reason: 'Tên campaign sai mẫu MÃNV-VIT-SẢN PHẨM', assignable: false, count: 1, amount: '50000',
      rows: [{ kind: 'campaign', label: 'test camp 0711', detail: 'act_1', employee: 'LINHTX', date: '2026-11-07', amount: '50000' }] }] },
  can_assign: true, products: [{ uuid: product, name: 'PHONG THỦY NHÀ Ở', version: 3 }],
})

test('unknown product row opens a reconcilable breakdown; Leader/CEO assigns a raw name', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message))
  let assigned = false; const posts: unknown[] = []
  await page.route('**/api/**', async route => {
    const req = route.request(), url = new URL(req.url()), path = url.pathname
    if (path.endsWith('/auth/session/')) return route.fulfill({ json: { authenticated: true, username: 'qa', display_name: 'QA', capabilities: [], product_entitlements: [] } })
    if (path.endsWith('/crm/context/')) return route.fulfill({ json: { role: 'ceo', employee_uuid: employee, team_uuid: team, teams: [{ uuid: team, code: 'EDU', name: 'EDU' }], employees: [{ uuid: employee, code: 'LINHTX', name: 'QA Linh', team_uuid: team, job_title: 'Nhân sự chạy Ads' }] } })
    if (path.endsWith('/reports/products/unknown/')) return route.fulfill({ json: breakdown(assigned) })
    if (path.endsWith('/reports/products/aliases/')) { posts.push(req.postDataJSON()); assigned = true; return route.fulfill({ json: { uuid: product, version: 4, aliases: ['PHONG THUY CHO NHA O'] } }) }
    if (path.endsWith('/reports/products/')) return route.fulfill({ json: { source: 'facebook_sheet', metrics, groups: { employee_uuid: rows, employee_date: rows.map(r => ({ ...r, date: '2026-11-03' })), date: [{ key: '2026-11-03', ...metrics }] }, ads: [], team_metrics: metrics, team_uuid: team, selected_employee: '', definitions: '' } })
    if (path.endsWith('/freshness/') || path.endsWith('/webcake-version/') || path.endsWith('/webcake/version/')) return route.fulfill({ json: { version: '1' } })
    return route.fulfill({ json: { count: 0, results: [] } })
  })
  await page.goto(`/crm/reports?tab=products&team=${team}&from=2026-11-01&to=2026-11-30`)
  await page.getByRole('button', { name: 'Xem chi tiết Chưa xác định sản phẩm' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('2 đơn · 450.000')
  await expect(dialog.locator('.unknown-check')).toContainText('Tổng khớp dòng “Chưa xác định sản phẩm”: 450.000')
  await expect(dialog.locator('.unknown-group')).toHaveCount(2)
  await dialog.getByRole('button', { name: 'Combo 2 sách' }).click()
  await expect(dialog.locator('.unknown-row')).toContainText('WC-48410')
  await expect(dialog.getByRole('row', { name: /Combo 2 sách/ })).not.toContainText('Gán vào sản phẩm')
  // Raw name not in the catalogue: assign it to an existing product.
  await dialog.getByRole('button', { name: 'Gán vào sản phẩm…' }).click()
  await pickOption(page, dialog.getByRole('combobox', { name: 'Gán PHONG THUY CHO NHA O vào sản phẩm' }), 'PHONG THỦY NHÀ Ở')
  await dialog.getByRole('button', { name: 'Gán', exact: true }).click()
  await expect(dialog).toContainText('Đã gán “PHONG THUY CHO NHA O” vào PHONG THỦY NHÀ Ở.')
  expect(posts).toEqual([{ team, product, alias: 'PHONG THUY CHO NHA O', version: 3 }])
  await expect(dialog.locator('.unknown-group')).toHaveCount(1)
  await dialog.getByRole('tab', { name: /CPQC/ }).click()
  await expect(dialog).toContainText('Tên campaign sai mẫu MÃNV-VIT-SẢN PHẨM')
  await expect(dialog.locator('.unknown-check')).toContainText('50.000')
  expect(errors).toEqual([])
})
