import { test, expect, type BrowserContext } from '@playwright/test'
const account = { id: 'act_123', name: 'Tài khoản QA', currency: 'USD', timezone: 'Asia/Shanghai', today: '2026-10-12', default_from: '2026-10-05', default_to: '2026-10-11' }
const result = { uuid: 'qa-run', account_id: 'act_123', account_name: 'Tài khoản QA', currency: 'USD', timezone: 'Asia/Shanghai', from: '2026-10-05', to: '2026-10-11', status: 'complete', created_at: '2026-10-12T01:00:00Z', finished_at: '2026-10-12T01:00:02Z', error: '', total: '0.000000', row_count: 0 }
async function fixture(context: BrowserContext, role = 'ceo', mode = 'empty') {
  let created = false
  const run = { ...result, ...(mode === 'rows' ? { row_count: 51, total: '629.340000' } : mode === 'failed' ? { status: 'failed', total: null, row_count: null, error: 'Token hết hạn.' } : {}) }
  await context.route('**/api/**', async route => {
    const u = new URL(route.request().url()), p = u.pathname
    if (p.endsWith('/auth/session/')) return route.fulfill({ json: { authenticated: true, username: 'qa', capabilities: [], product_entitlements: [] } })
    if (p.endsWith('/crm/context/')) return route.fulfill({ json: { role, employee_uuid: 'qa', teams: [], employees: [] } })
    if (p.endsWith('/facebook/status/')) return route.fulfill({ json: { configured: true } })
    if (p.endsWith('/facebook/token/')) return route.fulfill({ json: { configured: true } })
    if (p.includes('/facebook/accounts/')) return route.fulfill({ json: { results: [account] } })
    if (p.endsWith('/facebook/fetches/')) {
      if (route.request().method() === 'POST') { expect(route.request().postDataJSON()).toEqual({ account_id: 'act_123', from: result.from, to: result.to }); created = true; return route.fulfill({ status: 202, json: { ...run, status: 'queued' } }) }
      return route.fulfill({ json: { results: created ? [run] : [], count: created ? 1 : 0 } })
    }
    if (p.endsWith('/qa-run/rows/')) return route.fulfill({ json: { results: mode === 'rows' ? Array.from({ length: u.searchParams.get('page') === '2' ? 1 : 50 }, (_, i) => ({ campaign_id: String(i), campaign_name: `Campaign QA ${i}`, date: '2026-10-05', spend: '12.34' })) : [] } })
    if (p.endsWith('/qa-run/')) return route.fulfill({ json: run })
    return route.fulfill({ status: 403, json: { detail: 'Denied' } })
  })
}
const url = '/crm/ads?tab=facebook'
test('Inline guide has Meta links; visible token clears after save without browser storage', async ({ page, context }) => {
  await fixture(context); await page.goto(url)
  const help = page.getByRole('button', { name: 'Hướng dẫn', exact: true })
  await expect(help).toHaveAttribute('aria-expanded', 'false'); await help.click()
  await expect(page.getByRole('link', { name: 'Meta Graph API Explorer' })).toHaveAttribute('href','https://developers.facebook.com/tools/explorer/')
  const input = page.getByLabel('Access Token', { exact: true })
  await input.fill('QA-fake-token-for-browser-test-only')
  await expect(input).toHaveValue('QA-fake-token-for-browser-test-only')
  await page.getByRole('button',{name:'Lưu token',exact:true}).click()
  await expect(input).toHaveValue('')
  await expect(page.getByText('Đã lưu token. Bấm “Kiểm tra kết nối” để lấy danh sách tài khoản.')).toBeVisible()
  expect(await page.evaluate(()=>JSON.stringify({...localStorage,...sessionStorage}))).not.toContain('QA-fake-token')
  await page.screenshot({path:'../../../.impeccable/review/facebook-token-desktop.png',fullPage:true})
  await page.setViewportSize({width:390,height:844})
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
  await page.screenshot({path:'../../../.impeccable/review/facebook-token-mobile.png',fullPage:true})
  await help.click(); await expect(page.locator('#facebook-token-guide')).toHaveCount(0)
  await page.reload(); await expect(input).toHaveValue('')
})
test('CEO selects account, fetches empty success, reloads history; mobile contained', async ({ page, context }) => {
  await fixture(context); await page.goto(url)
  await page.getByRole('button', { name: 'Kiểm tra kết nối' }).click()
  await page.getByRole('combobox', { name: 'Tài khoản quảng cáo', exact: true }).selectOption('act_123')
  await expect(page.getByLabel('Từ ngày', { exact: true })).toHaveValue('2026-10-05')
  await page.getByRole('button', { name: 'Lấy dữ liệu', exact: true }).click()
  await expect(page.getByText('Không có dòng chi phí trong kỳ', { exact: true })).toBeVisible()
  await expect(page.locator('.fb-source-total')).toContainText('0 USD')
  await expect(page.locator('.fb-source-total')).toContainText('0 dòng nguồn')
  await page.reload(); await expect(page.getByText('Không có dòng chi phí trong kỳ', { exact: true })).toBeVisible()
  await page.screenshot({ path: '../../../.impeccable/review/facebook-source-desktop.png', fullPage: true })
  await page.setViewportSize({ width: 390, height: 844 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.screenshot({ path: '../../../.impeccable/review/facebook-source-mobile.png', fullPage: true })
})
test('Rows preserve currency, paginate and allow keyboard scrolling', async ({ page, context }) => {
  await fixture(context, 'ceo', 'rows'); await page.goto(url + '&fetch=qa-run')
  await expect(page.locator('.facebook-source tbody tr')).toHaveCount(50)
  await expect(page.locator('.fb-source-total')).toContainText('629,34 USD')
  await page.getByRole('button', { name: 'Sau', exact: true }).click()
  await expect(page.locator('.facebook-source tbody tr')).toHaveCount(1)
  await page.getByRole('region', { name: 'Chi phí nguồn, cuộn ngang' }).focus()
  await expect(page.getByRole('region', { name: 'Chi phí nguồn, cuộn ngang' })).toBeFocused()
})
test('Failed snapshot never displays zero or a total', async ({ page, context }) => {
  await fixture(context, 'ceo', 'failed'); await page.goto(url + '&fetch=qa-run')
  await expect(page.getByText(/Token hết hạn/)).toBeVisible()
  await expect(page.locator('.fb-source-total')).toHaveCount(0)
})
test('Ads cannot render source view even with direct deep link', async ({ page, context }) => {
  await fixture(context, 'ads'); await page.goto(url + '&fetch=qa-run')
  await expect(page.locator('.facebook-source')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Lấy dữ liệu', exact: true })).toHaveCount(0)
})
