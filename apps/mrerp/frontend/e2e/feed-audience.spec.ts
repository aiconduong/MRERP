import { expect, test, type Page } from '@playwright/test'

// User 25/12/2026: the Bảng tin recipient picker uses the shared searchable Combobox — type right in the input,
// accent-insensitive search, no chips, and the list keeps its scroll position and screen placement across selections.
const employees = [
  { uuid: 'me', employee_code: 'HL', display_name: 'Hà Linh', team_uuid: 'edu', team_name: 'EDU' },
  { uuid: 'e1', employee_code: 'PL', display_name: 'Phạm Lan', team_uuid: 'edu', team_name: 'EDU' },
  { uuid: 'e2', employee_code: 'LQT', display_name: 'Lê Quang Trường', team_uuid: 'edu', team_name: 'EDU' },
  { uuid: 'e3', employee_code: 'KTH', display_name: 'Khúc Thị Huế', team_uuid: 'bo', team_name: 'BackOffice' },
  { uuid: 'e4', employee_code: 'CC', display_name: 'Cao Cường', team_uuid: 'san', team_name: 'Sàn' },
]
const teams = [{ uuid: 'bo', code: 'BO', name: 'BackOffice' }, { uuid: 'edu', code: 'EDU', name: 'EDU' }, { uuid: 'san', code: 'SAN', name: 'Sàn' }, { uuid: 'th', code: 'TH', name: 'Thái Lan' }]

async function mock(page: Page, posted: string[]) {
  await page.context().route('**/api/**', (route) => {
    const p = new URL(route.request().url()).pathname
    if (p.endsWith('/auth/session/')) return route.fulfill({ json: { authenticated: true, username: 'staff', employee_uuid: 'me', display_name: 'Hà Linh', capabilities: ['feed_domain.view_post', 'feed_domain.add_post'], product_entitlements: ['mrerp'] } })
    if (p === '/api/v1/feed/audience-options/') return route.fulfill({ json: { employees, teams } })
    if (p === '/api/v1/feed/highlights/') return route.fulfill({ json: { birthdays: [], newcomers: [] } })
    if (p === '/api/v1/feed/posts/' && route.request().method() === 'POST') { posted.push(route.request().postData() ?? ''); return route.fulfill({ status: 201, json: {} }) }
    return route.fulfill({ json: { count: 0, next: null, previous: null, results: [] } })
  })
}

for (const width of [1280, 375]) test(`grouped searchable combobox at ${width}px`, async ({ page }) => {
  const posted: string[] = []
  await page.setViewportSize({ width, height: 900 })
  await mock(page, posted)
  await page.goto('/')
  await page.getByRole('button', { name: 'Bạn muốn chia sẻ gì với mọi người?' }).click()
  await page.getByLabel('Nội dung bài viết').fill('Họp Team 15h')
  const input = page.getByRole('combobox', { name: 'Người nhận' })
  await expect(input).toHaveValue('Toàn công ty')
  await input.click()
  await expect(input).toBeFocused()
  const list = page.getByRole('listbox', { name: 'Người nhận' })
  await expect(list).toBeVisible()
  await page.waitForTimeout(100)
  expect(await list.evaluate((el) => el.scrollTop)).toBe(0)
  const mine = list.getByRole('group', { name: 'Team tôi' })
  const company = list.getByRole('group', { name: 'Toàn công ty' })
  const personal = list.getByRole('group', { name: 'Cá nhân' })
  await expect(mine.getByRole('option', { name: 'Cả Team EDU' })).toBeVisible()
  await expect(mine.getByRole('option', { name: /Phạm Lan/ })).toBeVisible()
  await expect(list.getByRole('option', { name: /Hà Linh/ })).toHaveCount(0)
  await expect(company.getByRole('option', { name: 'Tất cả nhân viên' })).toHaveAttribute('aria-selected', 'true')
  await expect(company.getByRole('option', { name: 'Team Sàn' })).toBeVisible()
  await expect(personal.getByRole('option', { name: /Cao Cường/ })).toBeVisible()
  await page.waitForTimeout(200)
  await page.screenshot({ path: `test-results/feed-audience-${width}.png` })

  await list.evaluate((el) => { el.scrollTop = 40 })
  const before = await list.evaluate((el) => ({ scrollTop: el.scrollTop, top: el.getBoundingClientRect().top }))
  await mine.getByRole('option', { name: /Phạm Lan/ }).click()
  const after = await list.evaluate((el) => ({ scrollTop: el.scrollTop, top: el.getBoundingClientRect().top }))
  expect(after.scrollTop).toBe(before.scrollTop)
  expect(Math.abs(after.top - before.top)).toBeLessThanOrEqual(1)
  await mine.getByRole('option', { name: /Phạm Lan/ }).click()
  await mine.getByRole('option', { name: 'Cả Team EDU' }).click()
  await expect(company.getByRole('option', { name: 'Tất cả nhân viên' })).toHaveAttribute('aria-selected', 'false')

  await input.fill('hue')
  await expect(personal.getByRole('option', { name: /Khúc Thị Huế/ })).toContainText('BackOffice')
  await personal.getByRole('option', { name: /Khúc Thị Huế/ }).click()
  await expect(list).toBeVisible()
  await expect(input).toHaveValue('')

  await input.fill('san')
  await expect(company.getByRole('option', { name: 'Team Sàn' })).toBeVisible()
  await input.press('ArrowDown')
  await input.press('Enter')
  await expect(list).toBeVisible()
  await expect(input).toHaveValue('')
  await expect(company.getByRole('option', { name: 'Team Sàn' })).toHaveAttribute('aria-selected', 'true')
  await company.getByRole('option', { name: 'Team Sàn' }).click()

  await page.keyboard.press('Escape')
  await expect(list).toHaveCount(0)
  await expect(input).toHaveValue('Team EDU, Khúc Thị Huế')
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow).toBeLessThanOrEqual(1)
  await page.getByRole('button', { name: 'Đăng bài' }).click()
  await expect.poll(() => posted.length).toBe(1)
  expect(posted[0]).toContain('["edu"]')
  expect(posted[0]).toContain('["e3"]')
})
