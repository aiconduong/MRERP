import { expect, test } from '@playwright/test'
import { pickOption } from './helpers/dropdown'

const baseRow = {
  employee_uuid: 'e1',
  code: 'MRE001',
  name: 'Nguyễn Thị A',
  title: 'Ads',
  department: 'Thái Lan',
  block: 'FB',
  market: 'Philippines',
  joined_on: '2026-01-01',
  official_on: '2026-02-01',
  standard: 26,
  base_salary: 8000000,
  byDays: 8000000,
  trial: 0,
  first3: 0,
  position_allowance: 0,
  diligence_allowance: 500000,
  responsibility_allowance: 0,
  other_allowance: 0,
  phone_allowance: 0,
  bhxh_enabled: false,
  bhxh_salary: 0,
  days_official: 26,
  days_probation: 0,
  days_t3: 0,
  workdays_total: 26,
  workdays_salary: 8000000,
  allowances_total: 500000,
  kpi_win: 0,
  kpi_ads: 0,
  bonus_holiday: 0,
  bonus_week_month: 0,
  bonus_quarter: 0,
  add_other: 0,
  add_other_reason: '',
  gross: 8500000,
  bhxh_deduction: 0,
  late_count: 0,
  late_fine: 0,
  minus_other: 0,
  minus_other_reason: '',
  reduce_85: false,
  reduce_reason: '',
  net: 8500000,
  paid: 0,
  due: 8500000,
  company_transfer: 0,
  cash: 0,
  bank: 8500000,
  payment_method: 'bank',
  note: '',
  auto: { days_official: 26, days_probation: 0, late_count: 0, late_fine: 0, bhxh_deduction: 0 },
}

const rows = [
  baseRow,
  { ...baseRow, employee_uuid: 'e2', code: 'MRE002', name: 'Trần Văn B', department: 'BackOffice', market: 'Thái Lan' },
  { ...baseRow, employee_uuid: 'e3', code: 'MRE003', name: 'Lê Thị C', department: '', market: 'Philippines' },
]

test('ô Team ở Bảng lương tìm không dấu, reset khi đổi Thị trường và không tràn ngang', async ({ page }) => {
  await page.route('**/api/v1/**', async route => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/v1/auth/session/') {
      return route.fulfill({ json: { authenticated: true, username: 'ceo', employee_code: 'MRE000', employee_uuid: 'ceo', display_name: 'CEO', rank: 'ceo', capabilities: [], product_entitlements: ['mrerp'], profile_confirmed: true } })
    }
    if (path === '/api/v1/payroll/month/') {
      const m = new URL(route.request().url()).searchParams.get('month') ?? '2026-11'
      return route.fulfill({ json: { month: m, standard: 26, locked: false, locked_at: null, rows, totals: { gross: 25500000, net: 25500000, paid: 0, due: 25500000, company_transfer: 0, cash: 0, bank: 25500000 } } })
    }
    return route.fulfill({ json: [] })
  })

  await page.setViewportSize({ width: 1366, height: 800 })
  await page.goto('/?workspace=notes')
  await page.getByRole('button', { name: 'Bảng lương', exact: true }).click()
  await expect(page.getByText('Nguyễn Thị A')).toBeVisible()

  const teamInput = page.getByRole('combobox', { name: 'Team', exact: true })
  await teamInput.click()
  await teamInput.fill('thai')
  await page.getByRole('listbox', { name: 'Team' }).getByRole('option', { name: 'Thái Lan' }).click()
  await expect(teamInput).toHaveValue('Thái Lan')
  await expect(page.getByText('Nguyễn Thị A')).toBeVisible()
  await expect(page.getByText('Trần Văn B')).toHaveCount(0)

  await pickOption(page, 'Thị trường', 'Thái Lan')
  await expect(teamInput).toHaveValue('')
  await expect(page.getByText('Trần Văn B')).toBeVisible()

  await pickOption(page, 'Thị trường', 'Mọi thị trường')
  await teamInput.click()
  await page.getByRole('listbox', { name: 'Team' }).getByRole('option', { name: 'Chưa có Team' }).click()
  await expect(page.getByText('Lê Thị C')).toBeVisible()
  await expect(page.getByText('Nguyễn Thị A')).toHaveCount(0)

  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1)
  await page.setViewportSize({ width: 375, height: 812 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1)
})
