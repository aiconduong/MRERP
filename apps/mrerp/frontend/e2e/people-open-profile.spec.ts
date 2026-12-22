// User 18/12/2026: "không bấm được vào từng nhân sự", "bấm vào được nhưng hiện ra rất chậm". The profile waited for the
// server with no sign of it, and the second, impatient press landed on the backdrop and closed the sheet.
// Runs on the local harness mockups/people-speed (made-up people, fake /api): E2E_BASE_URL=http://localhost:4231
import { expect, test, type Page } from '@playwright/test'

test.use({ viewport: { width: 1600, height: 900 } })
const open = async (page: Page, query: string) => {
  await page.goto(`/mockups/people-speed/index.html?effect=0&${query}`)
  await expect(page.getByText('Nhân sự mẫu 14', { exact: true })).toBeVisible()
}
const sheet = (page: Page) => page.getByRole('dialog', { name: 'Hồ sơ nhân sự' })
const person = (page: Page, n: number) => page.getByText(`Nhân sự mẫu ${n}`, { exact: true }).first()

test('the profile opens at once, before the server answers', async ({ page }) => {
  await open(page, 'delay=3000')
  await person(page, 14).click()
  await expect(sheet(page)).toBeVisible({ timeout: 1000 })
  await expect(sheet(page).getByRole('heading', { name: 'Nhân sự mẫu 14' })).toBeVisible()
})

test('a double press on a person keeps the profile open', async ({ page }) => {
  await open(page, 'delay=60')
  const box = (await person(page, 14).boundingBox())!
  for (const gap of [0, 150]) {
    await page.mouse.click(box.x + 5, box.y + 5)
    await page.waitForTimeout(gap + 100)
    await page.mouse.click(box.x + 5, box.y + 5)
    await page.waitForTimeout(300)
    await expect(sheet(page)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(sheet(page)).toBeHidden()
  }
})

test('a later press on the backdrop still closes the profile', async ({ page }) => {
  await open(page, 'delay=0')
  await person(page, 14).click()
  await expect(sheet(page)).toBeVisible()
  await page.waitForTimeout(900)
  await page.mouse.click(40, 500)
  await expect(sheet(page)).toBeHidden()
})

test('a profile closed before the answer does not come back', async ({ page }) => {
  await open(page, 'delay=800')
  await person(page, 14).click()
  await expect(sheet(page)).toBeVisible({ timeout: 600 })
  await page.keyboard.press('Escape')
  await page.waitForTimeout(1200)
  await expect(sheet(page)).toBeHidden()
})

test('newer data from the server replaces the list row, also in the form', async ({ page }) => {
  await open(page, 'delay=300')
  await page.evaluate(() => { (window as any).patch = { display_name: 'Tên mới từ máy chủ', version: 2 } })
  await person(page, 14).click()
  await expect(sheet(page).getByRole('heading', { name: 'Tên mới từ máy chủ' })).toBeVisible()
  await expect(sheet(page).getByLabel('Họ và tên', { exact: true })).toHaveValue('Tên mới từ máy chủ')
})

test('no access any more: the profile closes and says why', async ({ page }) => {
  await open(page, 'delay=100')
  await page.evaluate(() => { (window as any).fail = 404 })
  await person(page, 14).click()
  await expect(page.getByRole('alert')).toContainText('Lỗi thử.')
  await expect(sheet(page)).toBeHidden()
})

// User 18/12/2026 ("bấm không hiện"): only the photo and name opened the profile. The press effect (skins.css) moves a
// pressed button by 1px, which shrank its row-wide press area to the button, so the release missed it.
for (const part of [0.3, 0.5, 0.75, 0.97]) test(`the whole row opens the profile (at ${part * 100}% of its width)`, async ({ page }) => {
  await open(page, 'delay=0')
  const box = (await page.getByRole('row', { name: /TEST014/ }).boundingBox())!
  await page.mouse.move(box.x + box.width * part, box.y + box.height / 2)
  await page.mouse.down()
  await page.waitForTimeout(60) // a real finger or mouse stays down for a moment
  await page.mouse.up()
  await expect(sheet(page).getByRole('heading', { name: 'Nhân sự mẫu 14' })).toBeVisible({ timeout: 1500 })
})

test('one press opens the profile once, also from the keyboard', async ({ page }) => {
  await open(page, 'delay=0')
  const asked = () => page.evaluate(() => (window as any).calls.filter((p: string) => /employees\/e14\/$/.test(p)).length)
  await person(page, 14).click()
  await expect(sheet(page)).toBeVisible()
  expect(await asked()).toBe(1)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: /Nhân sự mẫu 14/ }).press('Enter')
  await expect(sheet(page)).toBeVisible()
  expect(await asked()).toBe(2)
})
