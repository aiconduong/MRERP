import { expect, test } from '@playwright/test'

test('HR cấp account và quản lý employment; CEO xem access bundle', async ({ page }) => {
  const demoPassword = process.env.E2E_DEMO_PASSWORD ?? 'Playwright-Only-1234!'
  const suffix = Date.now()
  const employeeCode = `MRE${suffix}`
  const username = employeeCode

  await page.goto('/')
  await page.getByLabel('Tài khoản').fill('hr.demo')
  await page.getByLabel('Mật khẩu', { exact: true }).fill(demoPassword)
  await page.getByRole('button', { name: 'Đăng nhập MRERP' }).click()

  await page.getByRole('button', { name: /^Tài khoản của/ }).click()
  await page.getByRole('menuitem', { name: 'Hồ sơ của tôi' }).click()
  await expect(page.getByRole('heading', { name: 'Hồ sơ của tôi' })).toBeVisible()
  await expect(page.getByText('Tài khoản & bảo mật', { exact: false })).toBeVisible()

  await page.getByRole('button', { name: 'Nhân sự', exact: true }).click()
  await page.getByRole('button', { name: /Thêm nhân sự/ }).click()
  await page.getByLabel('Mã nhân sự').fill(employeeCode)
  await page.getByRole('checkbox').uncheck()
  await page.getByRole('button', { name: 'Tạo Employee' }).click()

  const drawer = page.getByLabel('Hồ sơ nhân sự')
  await drawer.getByLabel('Họ và tên').fill('Hoàng Gia Huy')
  await drawer.getByRole('button', { name: 'Lưu hồ sơ chi tiết' }).click()
  await expect(drawer.getByLabel('Username cấp mới')).toHaveValue(username)
  await drawer.getByRole('button', { name: 'Cấp account' }).click()
  await expect(drawer.getByText('Mật khẩu tạm — chỉ hiển thị lần này')).toBeVisible()

  await drawer.getByLabel('Ghi chú thay đổi employment').fill('Kiểm tra khóa account khi tạm nghỉ')
  await drawer.getByRole('button', { name: 'Tạm nghỉ' }).click()
  await expect(drawer.locator('.profile-facts').getByText('Tạm nghỉ', { exact: true })).toBeVisible()
  await drawer.getByLabel('Ghi chú thay đổi employment').fill('Kích hoạt lại sau kiểm tra')
  await drawer.getByRole('button', { name: 'Kích hoạt lại' }).click()
  await expect(drawer.locator('.profile-facts').getByText('Thử việc', { exact: true })).toBeVisible()
  await drawer.getByLabel('Ghi chú thay đổi employment').fill('Kết thúc hồ sơ kiểm thử')
  page.once('dialog', (dialog) => dialog.accept())
  await drawer.getByRole('button', { name: 'Cho nghỉ việc' }).click()
  await expect(drawer.locator('.profile-facts').getByText('Nghỉ việc', { exact: true })).toBeVisible()

  await drawer.getByRole('button', { name: 'Đóng hồ sơ' }).click()
  await page.getByLabel('Xem theo vai trò debug').selectOption('ceo.demo')
  // User 02/12/2026: Quản trị and Tiến độ are no longer in the ERP menu.
  const menu = page.getByRole('navigation', { name: 'Chức năng MRERP' })
  await expect(menu.getByRole('button', { name: 'Quản trị', exact: true })).toHaveCount(0)
  await expect(menu.getByRole('button', { name: 'Tiến độ', exact: true })).toHaveCount(0)
})
