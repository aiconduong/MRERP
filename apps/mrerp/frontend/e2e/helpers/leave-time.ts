import type { Page } from '@playwright/test'
import { pickOption } from './dropdown'

export async function chooseLeaveTime(page: Page, start: string, end = start, startPeriod: 'am' | 'pm' = 'am', endPeriod: 'am' | 'pm' = 'pm') {
  await page.getByRole('button', { name: 'Thời gian nghỉ', exact: true }).click()
  const picker = page.getByRole('region', { name: 'Chọn thời gian nghỉ' })
  const label = (date: string) => `Chọn ngày ${new Intl.DateTimeFormat('vi-VN', { timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`))}`
  await picker.getByLabel('Tháng chọn nghỉ').fill(start.slice(0, 7))
  await picker.getByRole('button', { name: label(start), exact: true }).click()
  if (end !== start) {
    await picker.getByLabel('Tháng chọn nghỉ').fill(end.slice(0, 7))
    await picker.getByRole('button', { name: label(end), exact: true }).click()
    if (startPeriod !== 'am' || endPeriod !== 'pm') {
      await picker.locator('summary').click()
      await pickOption(page, picker.getByLabel('Buổi bắt đầu nghỉ'), startPeriod === 'am' ? 'Từ buổi sáng' : 'Từ buổi chiều')
      await pickOption(page, picker.getByLabel('Buổi kết thúc nghỉ'), endPeriod === 'pm' ? 'Hết buổi chiều' : 'Hết buổi sáng')
    }
  } else {
    await picker.getByRole('button', { name: startPeriod === endPeriod ? startPeriod === 'am' ? 'Buổi sáng' : 'Buổi chiều' : 'Cả ngày', exact: true }).click()
  }
  await picker.getByRole('button', { name: 'Xong', exact: true }).click()
}
