import { expect, test } from '@playwright/test'

test('Feedback Dropdown selects filter kind and resets to all', async ({ page }) => {
  const feedbackRequests: string[] = []

  await page.route('**/api/v1/**', async (route) => {
    const url = route.request().url()
    if (url.includes('/api/v1/auth/session/')) {
      return route.fulfill({
        json: {
          authenticated: true,
          username: 'nv01',
          employee_uuid: 'emp-1',
          display_name: 'Nhân viên 1',
          role: 'staff',
          permissions: [],
          start_screen: 'feed',
          profile_confirmed: true,
        },
      })
    }
    if (url.includes('/api/v1/feedback/')) {
      feedbackRequests.push(url)
      return route.fulfill({
        json: { count: 0, page: 1, page_size: 20, open_count: 0, closed_count: 0, results: [] },
      })
    }
    return route.fulfill({ json: { count: 0, results: [] } })
  })

  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/?workspace=feedback')

  const kindTrigger = page.getByRole('combobox', { name: 'Loại góp ý' })
  const sortTrigger = page.getByRole('combobox', { name: 'Sắp xếp và lọc' })
  await expect(kindTrigger).toBeVisible()
  await expect(sortTrigger).toBeVisible()
  await expect(kindTrigger).toHaveText('Tất cả')

  const kindBox = await kindTrigger.boundingBox()
  const sortBox = await sortTrigger.boundingBox()
  expect(kindBox).not.toBeNull()
  expect(sortBox).not.toBeNull()
  expect(Math.abs(kindBox!.y - sortBox!.y)).toBeLessThanOrEqual(2)
  expect(kindBox!.width).toBeLessThan(260)
  expect(sortBox!.width).toBeLessThan(260)

  await kindTrigger.click()
  await page.getByRole('option', { name: 'Lỗi', exact: true }).click()
  await expect(kindTrigger).toHaveText('Lỗi')
  await expect.poll(() => feedbackRequests.at(-1) ?? '').toContain('kind=bug')

  await kindTrigger.click()
  await page.getByRole('option', { name: 'Tất cả', exact: true }).click()
  await expect(kindTrigger).toHaveText('Tất cả')
  await expect.poll(() => {
    const last = feedbackRequests.at(-1) ?? ''
    return last.includes('/api/v1/feedback/') && !last.includes('kind=')
  }).toBe(true)
})
