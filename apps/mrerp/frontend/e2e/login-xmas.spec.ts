import { test, expect } from '@playwright/test'
for (const [w, h] of [[1758, 932], [1920, 1080], [1366, 768], [375, 812]]) test(`xmas ${w}`, async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-10T10:00:00'))
  await page.route('**/api/**', r => r.fulfill({ json: { authenticated: false } }))
  await page.setViewportSize({ width: w, height: h }); await page.goto('/')
  await expect(page.locator('.clean-login--xmas canvas.xmas-backdrop')).toBeAttached()
  await page.waitForTimeout(1500)
  const card = (await page.locator('.login-card-wrap').boundingBox())!
  expect(card.y + card.height).toBeLessThanOrEqual(h)
  await page.getByRole('textbox', { name: 'Tài khoản' }).click()  // the canvas never blocks the form
  await expect(page.getByRole('textbox', { name: 'Tài khoản' })).toBeFocused()
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
  await page.screenshot({ path: `test-results/xmas-${w}.png` })
})
test('outside the season the plain screen stays', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-03-10T10:00:00'))
  await page.route('**/api/**', r => r.fulfill({ json: { authenticated: false } }))
  await page.setViewportSize({ width: 1758, height: 932 }); await page.goto('/')
  await expect(page.locator('.login-card-wrap')).toBeVisible()
  await expect(page.locator('canvas.xmas-backdrop')).toHaveCount(0)
})
test('reduced motion: one still frame', async ({ browser }) => {
  const ctx = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 1758, height: 932 } })
  const page = await ctx.newPage()
  await page.clock.setFixedTime(new Date('2026-12-10T10:00:00'))
  await page.route('**/api/**', r => r.fulfill({ json: { authenticated: false } }))
  await page.goto('/'); await page.waitForTimeout(800)
  const a = await page.locator('canvas.xmas-backdrop').screenshot(); await page.waitForTimeout(600)
  const b = await page.locator('canvas.xmas-backdrop').screenshot()
  expect(Buffer.compare(a, b)).toBe(0)
  await ctx.close()
})
