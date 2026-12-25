import { expect, test } from '@playwright/test'
import { pickOption } from './helpers/dropdown'

test('Dropdown trong hộp thoại sự kiện chọn và lưu được trên màn hình 375px', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.route('**/api/v1/**', async route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (path === '/api/v1/auth/session/') {
      return route.fulfill({
        json: {
          authenticated: true,
          username: 'an',
          employee_uuid: 'me',
          display_name: 'Lê Minh An',
          rank: 'staff',
          capabilities: [],
          product_entitlements: ['mrerp'],
          profile_confirmed: true,
        },
      })
    }
    if (path.startsWith('/api/v1/calendar/')) {
      return route.fulfill({ json: request.method() === 'POST' ? { ...request.postDataJSON(), id: 'event-1' } : [] })
    }
    return route.fulfill({ json: { count: 0, results: [] } })
  })

  await page.goto('/?workspace=calendar')
  const create = page.getByRole('button', { name: 'Tạo sự kiện', exact: true })
  await create.click()
  const dialog = page.getByRole('dialog', { name: 'Tạo sự kiện' })
  const date = '2026-12-24'
  await dialog.getByRole('textbox', { name: 'Tiêu đề sự kiện' }).fill('Họp nhóm')
  await dialog.getByLabel('Ngày', { exact: true }).fill(date)

  await pickOption(page, 'Lặp lại', 'Hằng ngày')
  await pickOption(page, 'Kết thúc lặp', 'Vào ngày')
  const until = '2026-12-31'
  await dialog.getByLabel('Ngày kết thúc lặp').fill(until)
  await pickOption(page, 'Nhắc lịch', 'Trước 30 phút')

  const reminder = dialog.getByRole('combobox', { name: 'Nhắc lịch', exact: true })
  await reminder.click()
  const listbox = page.getByRole('listbox')
  await expect(listbox).toBeVisible()
  const bounds = await listbox.boundingBox()
  expect(bounds!.x).toBeGreaterThanOrEqual(0)
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(375)

  await page.keyboard.press('Escape')
  await expect(listbox).toBeHidden()
  await expect(dialog).toBeVisible()
  await expect(reminder).toBeFocused()
  expect(await dialog.evaluate(element => element.scrollWidth)).toBeLessThanOrEqual(351)

  const saved = page.waitForRequest(request => new URL(request.url()).pathname === '/api/v1/calendar/events/' && request.method() === 'POST')
  await dialog.getByRole('button', { name: 'Tạo sự kiện' }).click()
  expect((await saved).postDataJSON()).toMatchObject({
    title: 'Họp nhóm',
    recurrence: { freq: 'daily', until },
    reminder_minutes: 30,
  })
  await expect(dialog).toBeHidden()

  await create.click()
  await dialog.getByRole('combobox', { name: 'Nhắc lịch', exact: true }).click()
  await page.keyboard.press('Escape')
  await expect(listbox).toBeHidden()
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
})

test('Combobox người tham dự và tài liệu tìm không dấu, giữ danh sách mở và lưu đúng dữ liệu', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 800 })
  await page.route('**/api/v1/**', async route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (path === '/api/v1/auth/session/') {
      return route.fulfill({ json: { authenticated: true, username: 'an', employee_uuid: 'me', display_name: 'Lê Minh An', rank: 'staff', capabilities: [], product_entitlements: ['mrerp'], profile_confirmed: true } })
    }
    if (path === '/api/v1/calendar/people/') {
      return route.fulfill({ json: [
        { id: 'p1', full_name: 'Trần Thu Bình', position: 'Ads', department_name: 'EDU', avatar: null },
        { id: 'p2', full_name: 'Khúc Thị Huế', position: 'HR', department_name: 'BO', avatar: null },
      ] })
    }
    if (path === '/api/v1/docs/') {
      return route.fulfill({ json: [{ id: 'doc-1', title: 'Kịch bản họp' }] })
    }
    if (path.startsWith('/api/v1/calendar/')) {
      return route.fulfill({ json: request.method() === 'POST' ? { ...request.postDataJSON(), id: 'event-2' } : [] })
    }
    return route.fulfill({ json: { count: 0, results: [] } })
  })

  await page.goto('/?workspace=calendar')
  await page.getByRole('button', { name: 'Tạo sự kiện', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Tạo sự kiện' })
  await dialog.getByRole('textbox', { name: 'Tiêu đề sự kiện' }).fill('Họp kế hoạch')

  const attendeeInput = dialog.getByRole('combobox', { name: 'Thêm người tham dự' })
  await attendeeInput.click()
  await attendeeInput.fill('binh')
  const attendeeList = page.getByRole('listbox', { name: 'Thêm người tham dự' })
  await attendeeList.getByRole('option', { name: /Trần Thu Bình/ }).click()
  await expect(attendeeList).toBeVisible()
  await attendeeInput.fill('hue')
  await attendeeList.getByRole('option', { name: /Khúc Thị Huế/ }).click()
  await expect(attendeeList).toBeVisible()

  await page.keyboard.press('Escape')
  await expect(attendeeList).toHaveCount(0)
  await expect(dialog).toBeVisible()

  const docInput = dialog.getByRole('combobox', { name: 'Từ Tài liệu' })
  await docInput.click()
  await page.getByRole('listbox', { name: 'Từ Tài liệu' }).getByRole('option', { name: 'Kịch bản họp' }).click()
  await page.keyboard.press('Escape')

  const saved = page.waitForRequest(request => new URL(request.url()).pathname === '/api/v1/calendar/events/' && request.method() === 'POST')
  await dialog.getByRole('button', { name: 'Tạo sự kiện' }).click()
  expect((await saved).postDataJSON()).toMatchObject({
    title: 'Họp kế hoạch',
    attendee_ids: ['p1', 'p2'],
    attachments_add: [{ kind: 'doc', document_id: 'doc-1', title: 'Kịch bản họp' }],
  })
})

test('sửa sự kiện giữ người ngoài danh sách không nhân đôi, danh sách không tụt lên và Esc đóng danh sách', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 800 })
  const existingEvent = {
    id: 'ev-1',
    title: 'Họp cũ',
    type_id: null,
    all_day: false,
    start_at: '2026-12-25T09:00',
    end_at: '2026-12-25T10:00',
    location: '',
    meeting_link: '',
    description: '',
    reminder_minutes: 15,
    created_by: 'me',
    creator_name: 'Lê Minh An',
    can_edit: true,
    attendees: [{ user_id: 'old-1', full_name: 'Người Cũ', avatar: null }],
    attachments: [],
    recurrence: null,
  }
  await page.route('**/api/v1/**', async route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (path === '/api/v1/auth/session/') {
      return route.fulfill({ json: { authenticated: true, username: 'an', employee_uuid: 'me', display_name: 'Lê Minh An', rank: 'staff', capabilities: [], product_entitlements: ['mrerp'], profile_confirmed: true } })
    }
    if (path === '/api/v1/calendar/people/') {
      return route.fulfill({ json: [
        { id: 'p1', full_name: 'Trần Thu Bình', position: 'Ads', department_name: 'EDU', avatar: null },
        { id: 'p2', full_name: 'Khúc Thị Huế', position: 'HR', department_name: 'BO', avatar: null },
      ] })
    }
    if (path === '/api/v1/calendar/events/ev-1/') {
      return route.fulfill({ json: request.method() === 'PUT' ? { ...existingEvent, ...request.postDataJSON() } : existingEvent })
    }
    if (path.startsWith('/api/v1/calendar/')) return route.fulfill({ json: [] })
    return route.fulfill({ json: { count: 0, results: [] } })
  })

  await page.goto('/?workspace=calendar&event=ev-1')
  await page.getByRole('button', { name: 'Sửa', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Sửa sự kiện' })
  const attendeeInput = dialog.getByRole('combobox', { name: 'Thêm người tham dự' })
  await attendeeInput.click()
  const attendeeList = page.getByRole('listbox', { name: 'Thêm người tham dự' })
  const beforeTop = (await attendeeList.boundingBox())!.y
  await attendeeList.getByRole('option', { name: /Trần Thu Bình/ }).click()
  const midTop = (await attendeeList.boundingBox())!.y
  expect(Math.abs(midTop - beforeTop)).toBeLessThanOrEqual(1)

  await attendeeInput.fill('hue')
  await attendeeList.getByRole('option', { name: /Khúc Thị Huế/ }).click()
  await page.keyboard.press('Escape')
  await expect(attendeeList).toHaveCount(0)
  await expect(dialog).toBeVisible()

  const saved = page.waitForRequest(request => new URL(request.url()).pathname === '/api/v1/calendar/events/ev-1/' && request.method() === 'PUT')
  await dialog.getByRole('button', { name: 'Lưu', exact: true }).click()
  expect((await saved).postDataJSON().attendee_ids).toEqual(['old-1', 'p1', 'p2'])
})
