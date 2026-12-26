import { closeRewardDialog, openRewardAction } from './helpers/rewards'
import { expect, test } from '@playwright/test'

const demoPassword = process.env.E2E_DEMO_PASSWORD ?? 'Playwright-Only-1234!'

async function login(page: import('@playwright/test').Page, username: string) {
  await page.goto('/')
  await page.getByLabel('Tài khoản').fill(username)
  await page.getByLabel('Mật khẩu', { exact: true }).fill(demoPassword)
  await page.getByRole('button', { name: 'Đăng nhập MRERP' }).click()
  await expect(page.getByRole('button', { name: /Mở hồ sơ của/ })).toBeVisible()
}

test('HR chạy pipeline tuyển dụng và chuyển ứng viên thành Employee thử việc', async ({ page }) => {
  const marker = Date.now().toString()
  const position = 'Nhân viên Ads QA' // JD from the E2E fixture; positions come from Documents.
  const candidate = 'Hồ Minh Khoa'
  await login(page, 'hr.demo')
  await page.getByRole('button', { name: /Chuyển sản phẩm/ }).click()  // 02/12/2026: products are in the switcher menu
  await expect(page.getByRole('link', { name: 'Tài sản (mở tab mới)' })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Tuyển dụng', exact: true }).click()
  await page.getByRole('tab', { name: /Tin tuyển/ }).click(); await page.getByRole('button', {name:'Bản nháp & chờ duyệt'}).click()
  await page.getByRole('button', { name: 'Tạo tin tuyển', exact: true }).click()
  await page.getByLabel('Team').selectOption({ label: 'Alpha' })
  await page.getByLabel('Vị trí').selectOption({ label: position })
  await page.getByLabel('Số lượng').fill('1')
  await page.getByRole('button', { name: 'Gửi duyệt' }).click()
  await page.locator('.recruitment-request-row').filter({hasText:position}).getByRole('button',{name:'Duyệt',exact:true}).click()
  await expect(page.locator('.recruitment-request-row').filter({ hasText: position })).toContainText('Đã duyệt')

  await page.getByRole('tab', { name: 'Ứng viên',exact:true }).click(); await page.getByRole('button',{name:'Thêm ứng viên',exact:true}).click()
  await page.getByLabel('Vị trí tuyển').selectOption({ label: `${position} · Alpha` })
  await page.getByLabel('Họ tên ứng viên').fill(candidate)
  await page.getByLabel('Email ứng viên').fill(`candidate-${marker}@example.test`)
  await page.getByRole('button', { name: 'Thêm', exact: true }).click()
  await page.locator('.candidate-card').filter({ hasText: candidate }).filter({ hasText: position }).click()
  for (const stage of ['Sàng lọc', 'Phỏng vấn', 'Đã tuyển']) {
    await page.getByRole('button', { name: stage, exact: true }).click()
  }
  await page.getByPlaceholder('Mã nhân sự').fill(`P3-${marker}`)
  await page.getByRole('button', { name: 'Tạo nhân sự thử việc' }).click()
  await expect(page.locator('.candidate-inspector').getByRole('heading', { name: candidate })).toBeVisible()
})

test('Leader phát hành tài liệu Team và Staff trong Team đọc được', async ({ page }) => {
  const marker = Date.now().toString()
  const title = `Hướng dẫn Alpha ${marker}`
  await login(page, 'leader.demo')
  await page.getByRole('button', { name: /Chuyển sản phẩm/ }).click()  // 02/12/2026: products are in the switcher menu
  const assetControlLink = page.getByRole('navigation', { name: 'Hệ sinh thái MR ECOM' }).getByRole('link', { name: 'Tài sản (mở tab mới)' })
  await expect(assetControlLink).toBeVisible()
  await expect(assetControlLink).toHaveAttribute('href', 'https://www.mrecomapp.click/')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Tài liệu', exact: true }).click()
  const jdFolder = page.getByRole('button', { name: /^JD tuyển dụng\s*\d+ tài liệu$/ })
  await expect(jdFolder).toBeVisible() // The fixture always has the JD folder; enter it to create documents.
  await jdFolder.click()
  await page.getByRole('button', { name: 'Tạo tài liệu' }).click()
  const composer = page.locator('.document-composer')
  await composer.getByLabel('Tiêu đề').fill(title)
  await composer.getByLabel('Phân loại').fill('E2E')
  await composer.locator('select[multiple]').selectOption({ label: 'Alpha' })
  await composer.getByLabel('Mô tả').fill('Tài liệu kiểm thử ACL Team')
  await composer.getByLabel('Liên kết', {exact:true}).fill('https://example.com/phase3-team-guide')
  await composer.getByRole('button', { name: 'Phát hành', exact: true }).click()
  await expect(page.locator('.document-row').filter({ hasText: title })).toBeVisible()
  await expect(page.locator('.document-row').filter({ hasText: title })).toHaveAttribute('href','https://example.com/phase3-team-guide')

  await closeRewardDialog(page);await page.getByLabel('Xem theo vai trò debug').selectOption('staff.demo')
  await expect(page.getByRole('button', { name: 'Tài khoản của Nguyễn Minh Anh' })).toBeVisible()
  await page.getByRole('button', { name: 'Tài liệu', exact: true }).click()
  await page.getByRole('button', { name: /^JD tuyển dụng\s*\d+ tài liệu$/ }).click()
  await expect(page.locator('.document-row').filter({ hasText: title })).toBeVisible()
})

test('Recognition tách khỏi sao, Staff thấy ledger và lưu notification preference', async ({ page }) => {
  const marker = Date.now().toString()
  const message = `Hợp tác tốt ${marker}`
  const reason = `Hoàn thành mục tiêu ${marker}`
  await login(page, 'hr.demo')
  await page.getByRole('button', { name: 'Đánh giá & Đổi thưởng', exact: true }).click()
  await openRewardAction(page, 'Hạn mức Team')
  await page.getByRole('combobox', { name: 'Team', exact: true }).selectOption({ label: 'Alpha' })
  await page.getByLabel('Hạn mức sao', { exact: true }).fill('1000000')
  await page.getByRole('button', { name: 'Lưu hạn mức', exact: true }).click()
  await expect(page.locator('dialog.reward-dialog').getByText('Đã lưu hạn mức.', { exact: true })).toBeVisible()
  await closeRewardDialog(page);await page.getByLabel('Xem theo vai trò debug').selectOption('leader.demo')
  await page.getByRole('button',{name:'Đánh giá & Đổi thưởng',exact:true}).click();await page.getByRole('button',{name:'Đánh giá nhân sự',exact:true}).click()
  await page.getByRole('button', { name: 'Phiếu đánh giá', exact: true }).click()
  await page.getByRole('button', { name: /(?:Đánh giá|Xem) Nguyễn Minh Anh/ }).click()
  await page.getByRole('tab', { name: 'Thưởng / Phạt' }).click();await page.locator('.employee-recognition summary').click()
  await page.getByLabel('Chủ đề ghi nhận').fill('Hợp tác')
  await page.getByLabel('Đóng góp của nhân sự').fill(message)
  await page.getByRole('button', { name: 'Ghi nhận đóng góp', exact: true }).click()
  await expect(page.locator('.employee-recognition article').filter({ hasText: message })).toBeVisible()
  await page.getByRole('button', { name: 'Đánh giá & Đổi thưởng', exact: true }).click()
  await openRewardAction(page, 'Cấp sao')
  await page.getByRole('combobox', { name: 'Nhân sự', exact: true }).selectOption({ label: 'Nguyễn Minh Anh · Alpha' })
  await page.getByLabel('Số sao').fill('7')
  await page.getByLabel('Lý do').fill(reason)
  const grantResponse = page.waitForResponse((response) => response.url().includes('/api/v1/rewards/stars/grant/') && response.request().method() === 'POST')
  await page.getByRole('button', { name: 'Cấp / điều chỉnh sao' }).click()
  expect((await grantResponse).status()).toBe(201)

  await closeRewardDialog(page);await page.getByLabel('Xem theo vai trò debug').selectOption('staff.demo')
  await expect(page.getByRole('button', { name: 'Tài khoản của Nguyễn Minh Anh' })).toBeVisible()
  await page.getByRole('button', { name: 'Đánh giá & Đổi thưởng', exact: true }).click()
  await page.getByRole('button', { name: 'Lịch sử sao', exact: true }).click()
  await expect(page.getByText(reason, { exact: true })).toBeVisible()
  await closeRewardDialog(page);await page.getByRole('button', { name: /^Tài khoản của/ }).click()
  await page.getByRole('menuitem', { name: 'Cài đặt cá nhân' }).click()
  const preference = page.getByLabel('Bảng tin, tặng sao trong ERP')
  if (!(await preference.isChecked())) {
    const enableResponse = page.waitForResponse((response) => response.url().includes('/api/v1/settings/me/') && response.request().method() === 'PATCH')
    await preference.check()
    expect((await enableResponse).status()).toBe(200)
  }
  const disableResponse = page.waitForResponse((response) => response.url().includes('/api/v1/settings/me/') && response.request().method() === 'PATCH')
  await preference.uncheck()
  expect((await disableResponse).status()).toBe(200)
  await page.reload()
  await closeRewardDialog(page);await page.getByRole('button', { name: /^Tài khoản của/ }).click()
  await page.getByRole('menuitem', { name: 'Cài đặt cá nhân' }).click()
  await expect(page.getByLabel('Bảng tin, tặng sao trong ERP')).not.toBeChecked()
  const restoreResponse = page.waitForResponse((response) => response.url().includes('/api/v1/settings/me/') && response.request().method() === 'PATCH')
  await page.getByLabel('Bảng tin, tặng sao trong ERP').check()
  expect((await restoreResponse).status()).toBe(200)
})
