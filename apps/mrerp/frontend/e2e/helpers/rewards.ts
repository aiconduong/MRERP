import type { Page } from '@playwright/test'

export async function closeRewardDialog(page: Page) {
  const dialog = page.locator('dialog.reward-dialog')
  if (await dialog.count()) await dialog.getByRole('button', { name: 'Đóng', exact: true }).click()
}

export async function openRewardAction(page: Page, name: string) {
  await closeRewardDialog(page)
  const menu = page.locator('details.reward-management')
  if (await menu.getAttribute('open') === null) await menu.locator('summary').click()
  await menu.getByRole('button', { name, exact: true }).click()
}
