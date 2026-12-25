import { expect, test } from '@playwright/test'
import { pickOption } from './helpers/dropdown'

test('Select của kit giữ hợp đồng giá trị, nhãn và thao tác trong dialog native', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('/e2e/fixtures/kit-select.html')
  const dialog = page.getByRole('dialog', { name: 'Bộ lọc' })
  const trigger = dialog.getByLabel('Kỳ báo cáo')
  const change = dialog.getByLabel('Dữ liệu thay đổi')
  await expect(trigger).toHaveAttribute('id', 'period')
  await expect(trigger).toHaveAttribute('title', 'Đổi kỳ báo cáo')
  await expect(trigger).toHaveText('Khoảng thời gian dài đang được chọn')
  await expect(change).toHaveText('')
  await expect(dialog.getByRole('combobox', { name: 'Bộ lọc bị khóa' })).toBeDisabled()
  await expect(trigger).toHaveCSS('max-width', '112px')
  const text = trigger.getByText('Khoảng thời gian dài đang được chọn').locator('..')
  await expect(text).toHaveCSS('text-overflow', 'ellipsis')
  expect(await text.evaluate(element => element.scrollWidth > element.clientWidth)).toBe(true)

  await trigger.click()
  const options = dialog.getByRole('listbox').getByRole('option')
  await expect(options).toHaveText(['Khoảng thời gian dài đang được chọn', 'Tháng 2', 'Tháng 3', 'Tháng 4', 'Kỳ tháng 3'])
  await expect(options.nth(1)).toBeDisabled()
  await page.keyboard.press('ArrowDown')
  await expect(options.nth(2)).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(change).toHaveText('["3","3"]')
  await expect(trigger).toHaveText('Tháng 3')
  await pickOption(page, trigger, 'Khoảng thời gian dài đang được chọn')
  await expect(change).toHaveText('["Khoảng thời gian dài đang được chọn","Khoảng thời gian dài đang được chọn"]')

  await trigger.click()
  await page.keyboard.press('Escape')
  await expect(dialog.getByRole('listbox')).toBeHidden()
  await expect(trigger).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
})

test('Cấp quyền riêng hiển thị quyền theo nhóm và gửi mã quyền đã chọn', async ({ page }) => {
  const grants = '/api/v1/people/admin/grants/'
  await page.route('**/api/v1/people/**', route => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/v1/people/admin/matrix/') return route.fulfill({
      json: {
        modules: ['Nhân sự', 'Góp ý'],
        rows: [
          { module: 'Nhân sự', code: 'people_domain.view_hr_detail', label: 'Xem hồ sơ' },
          { module: 'Góp ý', code: 'feedback_domain.handle_feedback', label: 'Xử lý góp ý' },
        ],
      },
    })
    if (path === '/api/v1/people/employees/') return route.fulfill({
      json: { next: null, results: [{ uuid: 'emp', display_name: 'Nhân viên QA', employee_code: 'QA01', employment_status: 'official' }] },
    })
    return route.fulfill({ json: [] })
  })
  await page.goto('/e2e/fixtures/kit-select.html?view=grants')
  await page.getByRole('button', { name: 'Cấp quyền riêng' }).click()
  await page.getByPlaceholder('Tìm tên hoặc mã nhân sự…').fill('QA01')
  await page.getByRole('button', { name: /Nhân viên QA/ }).click()

  const trigger = page.getByLabel('Quyền', { exact: false })
  const select = page.getByRole('combobox').and(trigger)
  await select.click()
  const list = page.getByRole('listbox')
  await expect(list.getByRole('group', { name: 'Nhân sự' }).getByRole('option')).toHaveText(['Xem hồ sơ'])
  await expect(list.getByRole('group', { name: 'Góp ý' }).getByRole('option')).toHaveText(['Xử lý góp ý'])
  await list.getByRole('option', { name: 'Xử lý góp ý' }).click()
  const posted = page.waitForRequest(request => new URL(request.url()).pathname === grants && request.method() === 'POST')
  await page.getByRole('button', { name: 'Cấp quyền', exact: true }).click()
  expect((await posted).postDataJSON()).toMatchObject({ employee_uuid: 'emp', code: 'feedback_domain.handle_feedback' })
})

test('Select bắt buộc chặn gửi đến khi cả ba ô có giá trị', async ({ page }) => {
  const url = '**/api/v1/test/required-select/'
  const sent: unknown[] = []
  await page.route(url, route => {
    sent.push(route.request().postDataJSON())
    return route.fulfill({ status: 204 })
  })
  await page.goto('/e2e/fixtures/kit-select.html?view=required')
  const submit = page.getByRole('button', { name: 'Gửi' })
  const fields = ['Người duyệt', 'Hành chính nhân sự', 'Nhân sự']
  for (const [index, field] of fields.entries()) {
    await submit.click()
    await expect(page.getByLabel('Lỗi bắt buộc')).toHaveText(String([3, 5, 6][index]))
    expect(sent).toHaveLength(0)
    await pickOption(page, field, 'Nhân viên QA')
  }
  await submit.click()
  await expect.poll(() => sent).toEqual([Object.fromEntries(fields.map(field => [field, 'emp']))])
})

for (const width of [1280, 375]) {
  test.describe(`${width}px`, () => {
    test.use({ hasTouch: width === 375 })
    test(`Dropdown trong hồ sơ nhân sự và sửa lương hiện trên lớp phủ ở ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 812 })
      await page.route('**/api/v1/**', route => route.fulfill({ json: [] }))
      for (const [view, label, option] of [['drawer', 'Team hiện tại', 'Alpha'], ['payroll', 'Hình thức', 'Tiền mặt']]) {
        await page.goto(`/e2e/fixtures/kit-select.html?view=${view}`)
        const dialog = page.getByRole('dialog')
        const trigger = dialog.getByRole('combobox', { name: label, exact: true })
        await pickOption(page, trigger, option)
        await (view === 'drawer' ? expect(trigger).toHaveValue(option) : expect(trigger).toHaveText(option))
        await expect(trigger).toHaveCSS('height', width === 375 ? '44px' : view === 'drawer' ? '36px' : '40px')
        await trigger.click()
        const list = page.getByRole('listbox')
        await expect(list).toBeVisible()
        const bounds = await list.boundingBox()
        expect(bounds!.x).toBeGreaterThanOrEqual(0)
        expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width)
        await page.keyboard.press('Escape')
        await expect(list).toBeHidden()
        await expect(dialog).toBeVisible()
        await expect(trigger).toBeFocused()
        await page.keyboard.press('Escape')
        await expect(dialog).toBeHidden()
      }
    })
  })
}
