import { expect, test } from '@playwright/test'
import { chooseLeaveTime } from './helpers/leave-time'

test('Staff gửi đơn, Leader duyệt và HR thấy công bị ảnh hưởng', async ({ page }) => {
  const demoPassword = process.env.E2E_DEMO_PASSWORD ?? 'Playwright-Only-1234!'
  const seed = Date.now() + Math.floor(Math.random() * 1_000_000)
  const year = 3000 + (seed % 6000)
  const monthIndex = Math.floor(seed / 6000) % 12
  let monday = 1
  while (new Date(Date.UTC(year, monthIndex, monday)).getUTCDay() !== 1) monday += 1
  const monthNumber = String(monthIndex + 1).padStart(2, '0')
  const startDate = `${year}-${monthNumber}-${String(monday).padStart(2, '0')}`
  const endDate = `${year}-${monthNumber}-${String(monday + 1).padStart(2, '0')}`
  const month = `${year}-${monthNumber}`
  const ticketReason = `E2E Leave ticket ${year}-${monthNumber}-${monday}`
  const updatedReason = `${ticketReason} · đã sửa`
  let scheduledWorkdays = 0
  const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate()
  for (let day = 1; day <= daysInMonth; day += 1) {
    const weekday = new Date(Date.UTC(year, monthIndex, day)).getUTCDay()
    if (weekday > 0) scheduledWorkdays += 1
  }

  await page.goto('/')
  await page.getByLabel('Tài khoản').fill('staff.demo')
  await page.getByLabel('Mật khẩu', { exact: true }).fill(demoPassword)
  await page.getByRole('button', { name: 'Đăng nhập MRERP' }).click()
  await page.getByRole('button', { name: 'Nghỉ & Công', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Nghỉ & Công' })).toBeVisible()

  await page.getByRole('button', { name: 'Đơn của tôi', exact: true }).click()
  await chooseLeaveTime(page, startDate, endDate)
  await page.getByLabel('Lý do nghỉ').fill(ticketReason)
  await page.getByRole('button', { name: 'Gửi đơn xin nghỉ' }).click()
  const ownTicket = page.locator('.leave-ticket').filter({ hasText: ticketReason })
  await expect(ownTicket).toBeVisible()
  await expect(ownTicket.getByText('Chờ duyệt', { exact: true })).toBeVisible()
  await ownTicket.getByRole('button', { name: 'Sửa đơn' }).click()
  await page.getByLabel('Lý do nghỉ').fill(updatedReason)
  await page.getByRole('button', { name: 'Lưu thay đổi' }).click()
  await expect(page.locator('.leave-ticket').filter({ hasText: updatedReason })).toBeVisible()

  await page.getByLabel('Xem theo vai trò debug').selectOption('leader.demo')
  await expect(page.getByRole('button', { name: 'Tài khoản của Lê Quốc Huy' })).toBeVisible()
  await page.getByRole('button', { name: 'Nghỉ & Công', exact: true }).click()
  await page.getByRole('button', { name: /Cần duyệt/ }).click()
  const reviewTicket = page.locator('.leave-ticket').filter({ hasText: updatedReason })
  await expect(reviewTicket).toBeVisible()
  await reviewTicket.getByRole('button', { name: 'Duyệt' }).click()
  await page.getByRole('button', { name: 'Xác nhận xử lý' }).click()
  await expect(page.locator('.leave-ticket').filter({ hasText: updatedReason })).toHaveCount(0)

  await page.getByLabel('Xem theo vai trò debug').selectOption('hr.demo')
  await expect(page.getByRole('button', { name: 'Tài khoản của Trần Thu Trang' })).toBeVisible()
  await page.getByRole('button', { name: 'Nghỉ & Công', exact: true }).click()
  await expect(page.getByText('Tham khảo cho HR',{exact:true})).toHaveCount(0)
  await expect(page.getByRole('button',{name:'Xem công dự kiến',exact:true})).toHaveCount(0)
  // Projection remains a backend contract; it no longer adds another attendance UI.
  const response = await page.request.get(`/api/v1/leave/attendance/?month=${month}`)
  expect(response.ok()).toBeTruthy()
  const staffRow = (await response.json()).find((row:{employee_code:string})=>row.employee_code==='STF01')
  expect(Number(staffRow.approved_leave_days)).toBe(2)
  expect(Number(staffRow.projected_workdays)).toBe(scheduledWorkdays-2)
})
