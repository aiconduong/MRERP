import { expect, test } from '@playwright/test'

test('Staff đăng file, người khác tương tác/share và HR moderation', async ({ page }) => {
  const password = process.env.E2E_DEMO_PASSWORD ?? 'Playwright-Only-1234!'
  const marker = `E2E Feed ${Date.now()}`
  await page.goto('/')
  await page.getByLabel('Tài khoản').fill('staff.demo')
  await page.getByLabel('Mật khẩu', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Đăng nhập MRERP' }).click()
  await page.getByRole('button', { name: 'Bảng tin', exact: true }).click()
  await page.getByRole('button', { name: 'Bạn muốn chia sẻ gì với mọi người?' }).click()
  await page.getByPlaceholder(/Thông báo, cập nhật/).fill(marker)
  await page.locator('.fd-compose input[type=file]').setInputFiles({
    name: 'evidence.png',
    mimeType: 'image/png',
    buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x70, 0x77]),
  })
  await page.getByRole('button', { name: 'Đăng bài' }).click()
  await expect(page.locator('.fd-post').filter({ hasText: marker })).toBeVisible()

  await page.getByLabel('Xem theo vai trò debug').selectOption('other.demo')
  await expect(page.getByRole('button', { name: 'Tài khoản của Phạm Ngọc Mai' })).toBeVisible()
  await page.getByRole('button', { name: 'Bảng tin', exact: true }).click()
  const post = page.locator('.fd-post').filter({ hasText: marker })
  await post.locator('.fd-acts').getByRole('button', { name: 'Bình luận', exact: true }).click()  // ADR-0131: comments open on demand
  await post.getByPlaceholder('Viết bình luận…').fill('Đã nhận thông tin')
  await post.getByRole('button', { name: 'Gửi', exact: true }).click()
  await expect(post.getByText('Đã nhận thông tin', { exact: true })).toBeVisible()
  await post.locator('.fd-acts').getByRole('button', { name: 'Thích', exact: true }).click()
  await expect(post.locator('.fd-acts').getByRole('button', { name: 'Bỏ cảm xúc Thích' })).toBeVisible()
  await post.locator('.fd-acts').getByRole('button', { name: 'Chia sẻ', exact: true }).click()
  await post.locator('.fd-share').getByRole('button', { name: 'Chia sẻ', exact: true }).click()
  await expect(page.locator('.fd-post').filter({ hasText: marker })).toHaveCount(2)

  await page.getByLabel('Xem theo vai trò debug').selectOption('hr.demo')
  await expect(page.getByRole('button', { name: 'Tài khoản của Trần Thu Trang' })).toBeVisible()
  await page.getByRole('button', { name: 'Bảng tin', exact: true }).click()
  await expect(page.locator('.fd-post').filter({ hasText: marker })).toHaveCount(2)
  const original = page.locator('.fd-post').filter({ hasText: marker }).last()
  await original.getByRole('button', { name: 'Tùy chọn bài viết' }).click()
  await original.getByRole('menuitem', { name: 'Xóa bài viết' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Xóa bài viết' }).click()  // ADR-0132: in-app confirm
  await expect(page.getByText('Nội dung gốc không còn khả dụng').first()).toBeVisible()
})
