import { expect, test, type Page } from '@playwright/test'

type MonthMode = 'ok' | 'error'

async function setup(page: Page, { mode = 'ok', leave = 1, leavePending = 0.5, late = 3 }: { mode?: MonthMode; leave?: number; leavePending?: number; late?: number } = {}) {
  const sent: Record<string, unknown>[] = []
  await page.route('**/api/**', async route => {
    const req = route.request()
    const path = new URL(req.url()).pathname
    if (path === '/api/v1/auth/session/') {
      return route.fulfill({ json: { authenticated: true, username: 'demo', display_name: 'Demo', employee_code: 'DEMO001', employee_uuid: 'e1', capabilities: ['leave_domain.view_own_leave'] } })
    }
    if (path === '/api/v1/leave/requests/approver-options/') {
      return route.fulfill({
        json: {
          route: 'team',
          approvers: [{ uuid: 'lead', employee_code: 'MRE010', display_name: 'Leader Demo' }],
          default_approver_uuid: 'lead',
          hr_followers: [{ uuid: 'hr', employee_code: 'MRE054', display_name: 'HR Demo' }],
          default_hr_follower_uuid: 'hr',
        },
      })
    }
    if (path === '/api/v1/leave/requests/') {
      if (req.method() !== 'GET') {
        sent.push(req.postDataJSON())
        return route.fulfill({ json: {} })
      }
      return route.fulfill({ json: { count: 0, results: [] } })
    }
    if (path === '/api/v1/attendance-clock/my-month/') {
      if (mode === 'error') return route.fulfill({ status: 500, json: { detail: 'Lỗi máy chủ' } })
      return route.fulfill({
        json: {
          month: '2026-12',
          today: '2026-12-25',
          employee: { id: 'e1', name: 'Demo', code: 'DEMO001' },
          days: [],
          summary: {
            workdays: 10, late, late_minutes: 30, early: 0, early_minutes: 0, missing: 0,
            leave, leave_pending: leavePending, pending: 0, scheduled: 22, leave_quota: 12,
            leave_left: 10, leave_over: 0, np: 0, off_np: 0, leave_earned: 1, leave_used: leave,
          },
        },
      })
    }
    return route.fulfill({ status: 403, json: { detail: 'No fixture' } })
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Nghỉ & Công', exact: true }).click()
  return sent
}

const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)

test('nhắc khi mở Nghỉ (số lẻ ,5), chuyển tab Đến muộn, không nhắc lại, Hủy đóng form, Tiếp tục gửi được', async ({ page }) => {
  const sent = await setup(page, { leave: 1, leavePending: 0.5, late: 3 })
  await page.setViewportSize({ width: 1366, height: 900 })

  // 1. Mở Xin phép -> nhắc Nghỉ với 1,5 ngày; Hủy đóng cả form
  await page.getByRole('button', { name: 'Xin phép', exact: true }).click()
  const alert1 = page.getByRole('alertdialog')
  await expect(alert1).toBeVisible()
  await expect(alert1).toContainText('Bạn đã xin nghỉ 1,5 ngày trong tháng này. Bạn vẫn muốn tiếp tục?')
  expect(await fits(page)).toBe(true)
  await alert1.getByRole('button', { name: 'Hủy', exact: true }).click()
  await expect(alert1).toHaveCount(0)
  await expect(page.getByRole('dialog')).toHaveCount(0)

  // 2. Mở lại -> Tiếp tục giữ form -> chuyển sang Đến muộn hiện 3 buổi (đỏ) -> chuyển qua lại không nhắc lần hai
  await page.getByRole('button', { name: 'Xin phép', exact: true }).click()
  await expect(page.getByRole('alertdialog')).toContainText('1,5 ngày')
  await page.getByRole('alertdialog').getByRole('button', { name: 'Tiếp tục', exact: true }).click()
  await expect(page.getByRole('alertdialog')).toHaveCount(0)
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()

  await dialog.getByRole('button', { name: 'Đến muộn', exact: true }).click()
  const alert2 = page.getByRole('alertdialog')
  await expect(alert2).toBeVisible()
  await expect(alert2).toContainText('Bạn đã đi muộn 3 buổi trong tháng này. Theo quy định chỉ được đi muộn tối đa 2 lần 1 tháng, bạn vẫn muốn tiếp tục?')
  await expect(alert2.locator('strong')).toHaveClass(/text-danger/)
  await alert2.getByRole('button', { name: 'Tiếp tục', exact: true }).click()
  await expect(alert2).toHaveCount(0)

  // Chuyển qua Về sớm, Nghỉ, Đến muộn lại: không nhắc nữa
  await dialog.getByRole('button', { name: 'Về sớm', exact: true }).click()
  await expect(page.getByRole('alertdialog')).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Nghỉ', exact: true }).click()
  await expect(page.getByRole('alertdialog')).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Đến muộn', exact: true }).click()
  await expect(page.getByRole('alertdialog')).toHaveCount(0)

  // Gửi đơn vẫn được (chỉ nhắc, không chặn)
  await dialog.getByRole('button', { name: 'Gửi đơn', exact: true }).click()
  await expect.poll(() => sent.length).toBe(1)

  // Mobile 375px không tràn ngang khi hộp nhắc mở
  await page.setViewportSize({ width: 375, height: 812 })
  await page.getByRole('button', { name: 'Xin phép', exact: true }).click()
  await expect(page.getByRole('alertdialog')).toBeVisible()
  expect(await fits(page)).toBe(true)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('alertdialog')).toHaveCount(0)
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('API Bảng công lỗi thì tự đóng hộp nhắc, form dùng bình thường', async ({ page }) => {
  const sent = await setup(page, { mode: 'error' })
  await page.getByRole('button', { name: 'Xin phép', exact: true }).click()
  await expect(page.getByRole('alertdialog')).toHaveCount(0)
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Việc gia đình' }).click()
  await dialog.getByRole('button', { name: 'Gửi đơn', exact: true }).click()
  await expect.poll(() => sent.length).toBe(1)
})
