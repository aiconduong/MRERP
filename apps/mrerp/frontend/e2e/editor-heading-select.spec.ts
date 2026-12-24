import { expect, test } from '@playwright/test'

test('Kiểu chữ Select formats the active paragraph and restores editor focus in Ghi chú and Tài liệu', async ({ page }) => {
  const note = {
    id: 'n1',
    title: 'Ghi chú kiểm tra',
    content: '<p>Dòng một</p><p>Dòng hai</p>',
    color: '#ffffff',
    is_pinned: 0,
    is_archived: 0,
    folder_id: null,
    user_id: 'u1',
    is_owner: 1,
    shares: [],
    created_at: '2026-12-24T00:00:00Z',
    updated_at: '2026-12-24T00:00:00Z',
  }
  const doc = {
    id: 'd1',
    title: 'Tài liệu kiểm tra',
    doc_type: 'richtext',
    visibility: 'private',
    is_archived: 0,
    category_id: null,
    category_name: null,
    category_icon: null,
    category_color: null,
    folder_id: null,
    folder_name: null,
    created_by: 'u1',
    author_name: 'Nhân viên 1',
    is_owner: 1,
    share_permission: null,
    content: '<p>Đoạn A</p><p>Đoạn B</p>',
    shares: [],
    team_shares: [],
    created_at: '2026-12-24T00:00:00Z',
    updated_at: '2026-12-24T00:00:00Z',
  }

  await page.route('**/api/v1/**', async (route) => {
    const url = route.request().url()
    if (url.includes('/api/v1/auth/session/')) {
      return route.fulfill({
        json: {
          authenticated: true,
          username: 'nv01',
          employee_uuid: 'emp-1',
          display_name: 'Nhân viên 1',
          role: 'staff',
          permissions: [],
          start_screen: 'feed',
          profile_confirmed: true,
        },
      })
    }
    if (url.endsWith('/api/v1/notes/people/') || url.endsWith('/api/v1/notes/folders/')) return route.fulfill({ json: [] })
    if (url.includes('/api/v1/notes/n1/')) return route.fulfill({ json: note })
    if (url.includes('/api/v1/notes/')) return route.fulfill({ json: [note] })

    if (url.endsWith('/api/v1/docs/people/') || url.endsWith('/api/v1/docs/teams/') || url.endsWith('/api/v1/docs/categories/') || url.endsWith('/api/v1/docs/folders/')) {
      return route.fulfill({ json: [] })
    }
    if (url.includes('/api/v1/docs/d1/')) return route.fulfill({ json: doc })
    if (url.includes('/api/v1/docs/')) return route.fulfill({ json: [doc] })

    return route.fulfill({ json: { count: 0, results: [] } })
  })

  // 1. NotesWorkspace
  await page.goto('/?workspace=notes')
  await page.getByText('Ghi chú kiểm tra').click()
  const noteEditor = page.locator('.note-prosemirror .ProseMirror')
  await expect(noteEditor).toBeVisible()
  await noteEditor.getByText('Dòng hai').click()
  await page.getByRole('combobox', { name: 'Kiểu chữ' }).click()
  await page.getByRole('option', { name: 'Tiêu đề 1', exact: true }).click()
  await expect(noteEditor.locator('h1')).toHaveText('Dòng hai')
  await expect(noteEditor).toBeFocused()

  // 2. DocsWorkspace
  await page.goto('/?workspace=documents')
  await page.getByText('Tài liệu kiểm tra').click()
  const docEditor = page.locator('.doc-prosemirror .ProseMirror')
  await expect(docEditor).toBeVisible()
  await docEditor.getByText('Đoạn B').click()
  await page.getByRole('combobox', { name: 'Kiểu chữ' }).click()
  await page.getByRole('option', { name: 'Tiêu đề 2', exact: true }).click()
  await expect(docEditor.locator('h2')).toHaveText('Đoạn B')
  await expect(docEditor).toBeFocused()
})
