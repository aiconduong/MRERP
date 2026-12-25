import { expect, test, type Page } from '@playwright/test'

type MonthMode = 'ok' | 'error'

async function setup(page: Page, { mode = 'ok', leave = 1, leavePending = 0.5, late = 3 }: { mode?: MonthMode; leave?: number; leavePending?: number; late?: number } = {}) {
  const sent: Record<string, unknown>[] = []
  let monthCalls = 0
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
      monthCalls++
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
  return { sent, monthCalls: () => monthCalls }
}

const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)

for (const width of [1366, 375]) test(`mở form và chuyển tab không nhắc; gửi thì hỏi, Hủy giữ dữ liệu, Tiếp tục gửi 1 lần (${width}px)`, async ({ page }) => {
  const { sent, monthCalls } = await setup(page, { leave: 1, leavePending: 0.5, late: 3 })
  await page.setViewportSize({ width, height: 812 })

  await page.getByRole('button', { name: 'Xin phép', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await expect(page.getByRole('alertdialog')).toHaveCount(0)

  // Chuyển qua lại giữa các tab không hiện hộp
  await dialog.getByRole('button', { name: 'Đến muộn', exact: true }).click()
  await expect(page.getByRole('alertdialog')).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Về sớm', exact: true }).click()
  await expect(page.getByRole('alertdialog')).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Nghỉ', exact: true }).click()
  await expect(page.getByRole('alertdialog')).toHaveCount(0)
  expect(monthCalls()).toBe(0)

  // Chọn lý do, nhập ghi chú rồi bấm Gửi đơn -> hiện hộp nhắc Nghỉ 1,5 ngày
  await dialog.getByRole('button', { name: 'Việc gia đình' }).click()
  await dialog.getByLabel('Ghi chú').fill('Đưa người nhà đi khám')
  await dialog.getByRole('button', { name: 'Gửi đơn', exact: true }).click()
  const alert1 = page.getByRole('alertdialog')
  await expect(alert1).toBeVisible()
  await expect(alert1).toContainText('Bạn đã xin nghỉ 1,5 ngày trong tháng này. Bạn vẫn muốn tiếp tục?')
  expect(await fits(page)).toBe(true)

  // Hủy chỉ đóng hộp, giữ nguyên form và ghi chú, không gọi API gửi đơn
  await alert1.getByRole('button', { name: 'Hủy', exact: true }).click()
  await expect(alert1).toHaveCount(0)
  await expect(dialog).toBeVisible()
  await expect(dialog.getByLabel('Ghi chú')).toHaveValue('Đưa người nhà đi khám')
  expect(sent).toHaveLength(0)

  // Bấm Gửi đơn lại vẫn hỏi -> Tiếp tục gửi đúng 1 lần
  await dialog.getByRole('button', { name: 'Gửi đơn', exact: true }).click()
  await expect(alert1).toBeVisible()
  await alert1.getByRole('button', { name: 'Tiếp tục', exact: true }).click()
  await expect.poll(() => sent.length).toBe(1)
  expect(sent[0]).toMatchObject({ reason: 'Việc gia đình: Đưa người nhà đi khám' })
})

test('Đến muộn > 2 tô đỏ; thiếu lý do không hiện hộp; API Bảng công lỗi thì gửi luôn', async ({ page }) => {
  const { sent } = await setup(page, { late: 3 })
  await page.getByRole('button', { name: 'Xin phép', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Đến muộn', exact: true }).click()

  // Thiếu lý do (chọn Khác nhưng bỏ trống): báo lỗi, không hiện hộp
  await dialog.getByRole('button', { name: 'Khác', exact: true }).click()
  await dialog.getByRole('button', { name: 'Gửi đơn', exact: true }).click()
  await expect(page.getByRole('alertdialog')).toHaveCount(0)
  expect(sent).toHaveLength(0)

  // Điền lý do và gửi -> hiện hộp Đến muộn 3 buổi (đỏ), Esc đóng hộp giữ form
  await dialog.getByRole('textbox', { name: 'Lý do' }).fill('Kẹt xe')
  await dialog.getByRole('button', { name: 'Gửi đơn', exact: true }).click()
  const alert = page.getByRole('alertdialog')
  await expect(alert).toBeVisible()
  await expect(alert).toContainText('Bạn đã đi muộn 3 buổi trong tháng này. Theo quy định chỉ được đi muộn tối đa 2 lần 1 tháng, bạn vẫn muốn tiếp tục?')
  await expect(alert.locator('strong')).toHaveClass(/text-danger/)
  await page.keyboard.press('Escape')
  await expect(alert).toHaveCount(0)
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('textbox', { name: 'Lý do' })).toHaveValue('Kẹt xe')
  expect(sent).toHaveLength(0)
})

test('API Bảng công lỗi lúc bấm gửi thì đóng hộp và gửi đơn luôn', async ({ page }) => {
  const { sent } = await setup(page, { mode: 'error' })
  await page.getByRole('button', { name: 'Xin phép', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Việc gia đình' }).click()
  await dialog.getByRole('button', { name: 'Gửi đơn', exact: true }).click()
  await expect.poll(() => sent.length).toBe(1)
  await expect(page.getByRole('alertdialog')).toHaveCount(0)
})
