import type { Locator, Page } from '@playwright/test'

export async function pickOption(page: Page, name: string | Locator, option: string | RegExp) {
  const trigger = typeof name === 'string' ? page.getByRole('combobox', { name, exact: true }) : name
  await trigger.click()
  await page.getByRole('option', { name: option, exact: true }).click()
}
