import { expect, test, type Page } from '@playwright/test'

async function setup(page: Page, viewport: { width: number; height: number }) {
  await page.setViewportSize(viewport)
  const people = Array.from({ length: 8 }, (_, i) => ({
    uuid: `p-${i + 1}`,
    employee_code: `MRE00${i + 1}`,
    display_name: `Nhân sự Demo ${i + 1}`,
  }))
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/v1/auth/session/') {
      return route.fulfill({
        json: {
          authenticated: true,
          username: 'demo',
          display_name: 'Demo',
          employee_code: 'DEMO001',
          employee_uuid: 'e1',
          capabilities: ['leave_domain.view_own_leave'],
        },
      })
    }
    if (path === '/api/v1/leave/requests/approver-options/') {
      return route.fulfill({
        json: {
          route: 'team',
          approvers: people.slice(0, 5),
          default_approver_uuid: 'p-1',
          hr_followers: people.slice(4, 8),
          default_hr_follower_uuid: 'p-5',
        },
      })
    }
    if (path === '/api/v1/leave/requests/') {
      return route.fulfill({ json: { count: 0, results: [] } })
    }
    return route.fulfill({ status: 403, json: { detail: 'No fixture' } })
  })
  await page.goto('/')
  if (viewport.width < 640) await page.getByRole('button', { name: 'Mở menu' }).click()
  await page.getByRole('button', { name: 'Nghỉ & Công', exact: true }).click()
  await page.getByRole('button', { name: 'Xin phép', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  return dialog
}

async function measureHeightsDuringOpen(page: Page, targetLabel: string) {
  const dialog = page.getByRole('dialog')
  const base = await dialog.evaluate(el => el.scrollHeight)
  // Sample dialog.scrollHeight every animation frame around opening the combobox.
  await dialog.evaluate(d => {
    const samples: number[] = [d.scrollHeight]
    ;(window as unknown as { __hSamples: number[]; __hStop: boolean }).__hSamples = samples
    ;(window as unknown as { __hStop: boolean }).__hStop = false
    const tick = () => {
      samples.push(d.scrollHeight)
      if (!(window as unknown as { __hStop: boolean }).__hStop) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
  await dialog.getByRole('combobox', { name: targetLabel }).click()
  await expect(page.getByRole('listbox', { name: targetLabel })).toBeVisible()
  await page.waitForTimeout(150)
  const samples = await page.evaluate(() => {
    ;(window as unknown as { __hStop: boolean }).__hStop = true
    return (window as unknown as { __hSamples: number[] }).__hSamples
  })
  expect(Math.max(...samples)).toBe(base)
  expect(Math.min(...samples)).toBe(base)
}

test('mở Người duyệt và Hành chính nhân sự trong popup Xin nghỉ không làm scrollHeight đổi ở 1366px', async ({ page }) => {
  const dialog = await setup(page, { width: 1366, height: 900 })

  await measureHeightsDuringOpen(page, 'Hành chính nhân sự')
  const hrBox = (await dialog.getByRole('combobox', { name: 'Hành chính nhân sự' }).boundingBox())!
  const hrListBox = (await page.getByRole('listbox', { name: 'Hành chính nhân sự' }).boundingBox())!
  expect(Math.abs(hrListBox.x - hrBox.x)).toBeLessThan(20)
  await page.getByRole('listbox', { name: 'Hành chính nhân sự' }).getByRole('option', { name: /Nhân sự Demo 6/ }).click()
  await expect(dialog.getByRole('combobox', { name: 'Hành chính nhân sự' })).toHaveValue('Nhân sự Demo 6')

  await measureHeightsDuringOpen(page, 'Người duyệt')
  await page.getByRole('listbox', { name: 'Người duyệt' }).getByRole('option', { name: /Nhân sự Demo 2/ }).click()
  await expect(dialog.getByRole('combobox', { name: 'Người duyệt' })).toHaveValue('Nhân sự Demo 2 · Leader')
})

test('mở và chọn được ở 375px sau khi cuộn popup mà không đổi scrollHeight', async ({ page }) => {
  const dialog = await setup(page, { width: 375, height: 667 })
  const hrInput = dialog.getByRole('combobox', { name: 'Hành chính nhân sự' })
  await hrInput.scrollIntoViewIfNeeded()

  await measureHeightsDuringOpen(page, 'Hành chính nhân sự')
  await page.getByRole('listbox', { name: 'Hành chính nhân sự' }).getByRole('option', { name: /Nhân sự Demo 7/ }).click()
  await expect(hrInput).toHaveValue('Nhân sự Demo 7')
})
