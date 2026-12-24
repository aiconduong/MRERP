import { expect, test } from '@playwright/test'
import { pickOption } from './helpers/dropdown'

test('Dropdown trong hộp thoại sự kiện chọn và lưu được trên màn hình 375px', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.route('**/api/v1/**', async route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (path === '/api/v1/auth/session/') {
      return route.fulfill({
        json: {
          authenticated: true,
          username: 'an',
          employee_uuid: 'me',
          display_name: 'Lê Minh An',
          rank: 'staff',
          capabilities: [],
          product_entitlements: ['mrerp'],
          profile_confirmed: true,
        },
      })
    }
    if (path.startsWith('/api/v1/calendar/')) {
      return route.fulfill({ json: request.method() === 'POST' ? { ...request.postDataJSON(), id: 'event-1' } : [] })
    }
    return route.fulfill({ json: { count: 0, results: [] } })
  })

  await page.goto('/?workspace=calendar')
  const create = page.getByRole('button', { name: 'Tạo sự kiện', exact: true })
  await create.click()
  const dialog = page.getByRole('dialog', { name: 'Tạo sự kiện' })
  const date = '2026-12-24'
  await dialog.getByRole('textbox', { name: 'Tiêu đề sự kiện' }).fill('Họp nhóm')
  await dialog.getByLabel('Ngày', { exact: true }).fill(date)

  await pickOption(page, 'Lặp lại', 'Hằng ngày')
  await pickOption(page, 'Kết thúc lặp', 'Vào ngày')
  const until = '2026-12-31'
  await dialog.getByLabel('Ngày kết thúc lặp').fill(until)
  await pickOption(page, 'Nhắc lịch', 'Trước 30 phút')

  const reminder = dialog.getByRole('combobox', { name: 'Nhắc lịch', exact: true })
  await reminder.click()
  const listbox = page.getByRole('listbox')
  await expect(listbox).toBeVisible()
  const bounds = await listbox.boundingBox()
  expect(bounds!.x).toBeGreaterThanOrEqual(0)
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(375)

  await page.keyboard.press('Escape')
  await expect(listbox).toBeHidden()
  await expect(dialog).toBeVisible()
  await expect(reminder).toBeFocused()
  expect(await dialog.evaluate(element => element.scrollWidth)).toBeLessThanOrEqual(351)

  const saved = page.waitForRequest(request => new URL(request.url()).pathname === '/api/v1/calendar/events/' && request.method() === 'POST')
  await dialog.getByRole('button', { name: 'Tạo sự kiện' }).click()
  expect((await saved).postDataJSON()).toMatchObject({
    title: 'Họp nhóm',
    recurrence: { freq: 'daily', until },
    reminder_minutes: 30,
  })
  await expect(dialog).toBeHidden()

  await create.click()
  await dialog.getByRole('combobox', { name: 'Nhắc lịch', exact: true }).click()
  await page.keyboard.press('Escape')
  await expect(listbox).toBeHidden()
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
})
