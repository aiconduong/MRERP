// User 18/12/2026: opening a profile was slow. Snow under the sheet's blurred backdrop made the browser blur the whole
// screen again on every frame (10–20 fps without a GPU, 55 without snow). The effect rests while a dialog is open.
// Runs on the local harness mockups/people-speed: E2E_BASE_URL=http://localhost:4231
import { expect, test, type Page } from '@playwright/test'

test.use({ viewport: { width: 1600, height: 900 } })
const draws = (page: Page) => page.evaluate(async () => {
  const real = CanvasRenderingContext2D.prototype.clearRect; let n = 0
  CanvasRenderingContext2D.prototype.clearRect = function (...a) { n++; return real.apply(this, a) }
  await new Promise(r => setTimeout(r, 500))
  CanvasRenderingContext2D.prototype.clearRect = real
  return n
})
for (const effect of ['winter', 'spring']) test(`${effect} rests while a profile is open and goes on after`, async ({ page }) => {
  await page.goto(`/mockups/people-speed/index.html?delay=0&effect=${effect}`)
  await page.getByText('Nhân sự mẫu 14', { exact: true }).click()
  const sheet = page.getByRole('dialog', { name: 'Hồ sơ nhân sự' })
  await expect(sheet).toBeVisible()
  expect(await draws(page)).toBe(0)
  expect(await sheet.evaluate(el => getComputedStyle(el.parentElement!).backdropFilter)).toBe('none')
  await page.keyboard.press('Escape')
  await expect(sheet).toBeHidden()
  expect(await draws(page)).toBeGreaterThan(3)
})
