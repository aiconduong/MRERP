import { expect, test } from '@playwright/test'

test('Bảng tin tách bài toàn công ty và bài gửi riêng theo persona (Tổng quan đã bỏ 03/12/2026)', async ({ page }) => {
  const password = process.env.E2E_DEMO_PASSWORD ?? 'Playwright-Only-1234!'
  const marker = `${Date.now()}`
  const companyText = `Company E2E ${marker}`
  const directText = `Direct E2E ${marker}`
  await page.goto('/')
  await page.getByLabel('Tài khoản').fill('leader.demo')
  await page.getByLabel('Mật khẩu', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Đăng nhập MRERP' }).click()
  await page.getByRole('button', { name: 'Bảng tin', exact: true }).click()
  await page.getByRole('button', { name: 'Bạn muốn chia sẻ gì với mọi người?' }).click()
  await page.getByLabel('Nội dung bài viết').fill(companyText)
  await page.getByRole('button', { name: 'Đăng bài' }).click()
  await expect(page.getByRole('article').filter({ hasText: companyText })).toBeVisible()
  await page.getByRole('button', { name: 'Bạn muốn chia sẻ gì với mọi người?' }).click()
  await page.getByLabel('Nội dung bài viết').fill(directText)
  await page.getByRole('button', { name: 'Toàn công ty' }).click()  // 04/12/2026: grouped recipient dropdown
  await page.getByLabel('Tìm người nhận').fill('Nguyễn Minh Anh')
  await page.getByRole('listbox', { name: 'Người nhận' }).getByRole('option', { name: /Nguyễn Minh Anh/ }).click()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Đăng bài' }).click()
  await expect(page.getByRole('article').filter({ hasText: directText })).toBeVisible()

  await page.getByLabel('Xem theo vai trò debug').selectOption('other.demo')
  await expect(page.getByRole('button', { name: 'Tài khoản của Phạm Ngọc Mai' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Bảng tin', exact: true })).toBeVisible()
  await expect(page.getByRole('article').filter({ hasText: companyText })).toBeVisible()
  await expect(page.getByRole('article').filter({ hasText: directText })).toHaveCount(0)

  await page.getByLabel('Xem theo vai trò debug').selectOption('staff.demo')
  await expect(page.getByRole('button', { name: 'Tài khoản của Nguyễn Minh Anh' })).toBeVisible()
  await expect(page.getByRole('article').filter({ hasText: companyText })).toBeVisible()
  await expect(page.getByRole('article').filter({ hasText: directText })).toBeVisible()

  const notificationButton = page.getByRole('button', { name: /Thông báo, \d+ chưa đọc/ })
  await expect(notificationButton).toBeVisible()
  await notificationButton.click()
  await expect(page.getByRole('dialog', { name: 'Thông báo của tôi' })).toContainText(directText)

  await page.getByRole('button', { name: 'Cài đặt' }).click()
  const themeToggle = page.getByRole('checkbox', { name: 'Nền tối' })
  await page.locator('.theme-toggle').click()
  await expect(themeToggle).toBeChecked()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.getByRole('button', { name: 'Cài đặt' }).click()
  await page.locator('.theme-toggle').click()
  await expect(page.getByRole('checkbox', { name: 'Nền tối' })).not.toBeChecked()
})
