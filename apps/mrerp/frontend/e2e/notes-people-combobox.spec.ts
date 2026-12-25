import { expect, test } from '@playwright/test'

test('chia sẻ ghi chú 2 người, lọc Team ở Nhân sự và chọn 2 người ở Ngày nghỉ chung', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 800 })
  const note = { id: 'n1', title: 'Ghi chú họp', content: '<p>Nội dung</p>', color: '#ffffff', is_pinned: 0, is_archived: 0, folder_id: null, user_id: 'me', is_owner: 1, shares: [], created_at: '2026-12-25T01:00:00Z', updated_at: '2026-12-25T01:00:00Z' }
  const notePeople = [
    { id: 'np1', user_id: 'u1', full_name: 'Trần Thu Bình', username: 'binh', position: 'Ads', avatar: null },
    { id: 'np2', user_id: 'u2', full_name: 'Khúc Thị Huế', username: 'hue', position: 'HR', avatar: null },
  ]
  const shared: string[] = []

  await page.route('**/api/v1/**', async route => {
    const req = route.request()
    const path = new URL(req.url()).pathname
    if (path === '/api/v1/auth/session/') {
      return route.fulfill({ json: { authenticated: true, username: 'demo', employee_uuid: 'me', display_name: 'Admin', rank: 'ceo', capabilities: ['people_domain.view_employee', 'leave_domain.view_own_leave_request', 'leave_domain.manage_company_days'], product_entitlements: ['mrerp'], profile_confirmed: true } })
    }
    if (path === '/api/v1/notes/folders/') return route.fulfill({ json: [] })
    if (path === '/api/v1/notes/people/') return route.fulfill({ json: notePeople })
    if (path === '/api/v1/notes/') return route.fulfill({ json: [note] })
    if (path === '/api/v1/notes/n1/') return route.fulfill({ json: note })
    if (path === '/api/v1/notes/n1/share/' && req.method() === 'POST') {
      const { user_id } = req.postDataJSON() as { user_id: string }
      shared.push(user_id)
      const p = notePeople.find(x => x.user_id === user_id)!
      note.shares = [...note.shares, { id: `s-${user_id}`, shared_with: user_id, permission: 'view', full_name: p.full_name, username: p.username, avatar: null }] as never
      return route.fulfill({ json: { ok: true, shares: note.shares } })
    }
    if (path === '/api/v1/people/teams/') {
      return route.fulfill({ json: { count: 2, next: null, previous: null, results: [{ uuid: 't1', code: 'EDU', name: 'EDU', is_active: true }, { uuid: 't2', code: 'BO', name: 'BackOffice', is_active: true }] } })
    }
    if (path === '/api/v1/people/employees/') {
      return route.fulfill({ json: { count: 2, next: null, previous: null, results: [
        { uuid: 'e1', employee_code: 'MRE001', display_name: 'Phạm Lan', team: 't1', team_name: 'EDU', employment_status: 'official', employment_status_label: 'Chính thức', job_title: 'Ads', joined_on: '2026-01-01', account_active: true, has_account: true },
        { uuid: 'e2', employee_code: 'MRE002', display_name: 'Khúc Thị Huế', team: 't2', team_name: 'BackOffice', employment_status: 'official', employment_status_label: 'Chính thức', job_title: 'HR', joined_on: '2026-01-01', account_active: true, has_account: true },
      ], status_counts: { all: 2, official: 2, probation: 0 } } })
    }
    if (path === '/api/v1/people/leaders/') return route.fulfill({ json: [] })
    if (path === '/api/v1/leave/requests/') return route.fulfill({ json: { results: [], can_review: false, can_view_team: false, followed_teams: [] } })
    if (path === '/api/v1/leave/company-days/') {
      return route.fulfill({ json: { items: [], people: [
        { uuid: 'lp1', code: 'MRE001', name: 'Trần Thu Bình' },
        { uuid: 'lp2', code: 'MRE002', name: 'Khúc Thị Huế' },
      ] } })
    }
    if (path === '/api/v1/notes/folders/') return route.fulfill({ json: [] })
    if (path === '/api/v1/notes/') return route.fulfill({ json: [] })
    return route.fulfill({ status: 403, json: { detail: 'No fixture' } })
  })

  // 1. Notes: share with 2 people continuously
  await page.goto('/?workspace=notes')
  await page.getByRole('button', { name: 'Chia sẻ', exact: true }).click()
  const shareInput = page.getByRole('dialog').getByRole('combobox', { name: 'Chia sẻ với nhân viên' })
  await shareInput.click()
  await shareInput.fill('binh')
  const shareList = page.getByRole('listbox', { name: 'Chia sẻ với nhân viên' })
  await shareList.getByRole('option', { name: /Trần Thu Bình/ }).click()
  await expect(shareList).toBeVisible()
  await shareInput.fill('hue')
  await shareList.getByRole('option', { name: /Khúc Thị Huế/ }).click()
  expect(shared).toEqual(['u1', 'u2'])
  await page.keyboard.press('Escape')

  // 2. People: filter by Team
  await page.goto('/?workspace=people')
  const teamInput = page.getByRole('combobox', { name: 'Lọc theo Team' })
  await teamInput.click()
  await teamInput.fill('back')
  await page.getByRole('listbox', { name: 'Lọc theo Team' }).getByRole('option', { name: /BackOffice/ }).click()
  await expect(page.getByText('Khúc Thị Huế')).toBeVisible()
  await expect(page.getByText('Phạm Lan')).toHaveCount(0)

  // 3. Leave: pick 2 people in Ngày nghỉ chung
  await page.getByRole('button', { name: 'Nghỉ & Công', exact: true }).click()
  await page.getByRole('button', { name: 'Ngày nghỉ chung' }).click()
  await page.getByRole('button', { name: 'Thêm ngày nghỉ chung' }).click()
  const dayDialog = page.getByRole('dialog')
  await dayDialog.getByRole('button', { name: 'Từng nhân sự' }).click()
  const peopleInput = dayDialog.getByRole('combobox', { name: 'Tìm nhân sự' })
  await peopleInput.click()
  await peopleInput.fill('binh')
  const peopleList = page.getByRole('listbox', { name: 'Tìm nhân sự' })
  await peopleList.getByRole('option', { name: /Trần Thu Bình/ }).click()
  await peopleInput.fill('hue')
  await peopleList.getByRole('option', { name: /Khúc Thị Huế/ }).click()
  await page.keyboard.press('Escape')
  await expect(dayDialog.getByRole('button', { name: 'Bỏ Trần Thu Bình' })).toBeVisible()
  await expect(dayDialog.getByRole('button', { name: 'Bỏ Khúc Thị Huế' })).toBeVisible()
})

test('form xin đến muộn không mặc định người duyệt/HCNS không hiện placeholder none và gửi đúng uuid', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 800 })
  let sentBody: Record<string, unknown> | null = null
  await page.route('**/api/v1/**', async route => {
    const req = route.request()
    const path = new URL(req.url()).pathname
    if (path === '/api/v1/auth/session/') {
      return route.fulfill({ json: { authenticated: true, username: 'demo', employee_code: 'DEMO001', employee_uuid: 'me', display_name: 'Staff Demo', rank: 'staff', capabilities: ['leave_domain.view_own_leave', 'leave_domain.submit_leave_request'], product_entitlements: ['mrerp'], profile_confirmed: true } })
    }
    if (path === '/api/v1/leave/requests/approver-options/') {
      return route.fulfill({ json: {
        route: 'team',
        approvers: [{ uuid: 'app-1', employee_code: 'LD1', display_name: 'Leader Một' }, { uuid: 'app-2', employee_code: 'LD2', display_name: 'Leader Hai' }],
        default_approver_uuid: null,
        hr_followers: [{ uuid: 'hr-1', employee_code: 'HR1', display_name: 'HCNS Một' }, { uuid: 'hr-2', employee_code: 'HR2', display_name: 'HCNS Hai' }],
        default_hr_follower_uuid: null,
      } })
    }
    if (path === '/api/v1/leave/requests/') {
      if (req.method() === 'POST') { sentBody = req.postDataJSON(); return route.fulfill({ status: 201, json: { uuid: 'req-1' } }) }
      return route.fulfill({ json: { results: [], can_review: false, can_view_team: false, followed_teams: [] } })
    }
    if (path === '/api/v1/notes/folders/') return route.fulfill({ json: [] })
    if (path === '/api/v1/notes/') return route.fulfill({ json: [] })
    return route.fulfill({ status: 403, json: { detail: 'No fixture' } })
  })

  await page.goto('/?workspace=notes')
  await page.getByRole('button', { name: 'Nghỉ & Công', exact: true }).click()
  await page.getByRole('button', { name: 'Xin phép', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Đến muộn', exact: true }).click()

  const approverInput = dialog.getByRole('combobox', { name: 'Người duyệt' })
  await approverInput.click()
  await expect(approverInput).not.toHaveAttribute('placeholder', 'none')
  await page.getByRole('listbox', { name: 'Người duyệt' }).getByRole('option', { name: /Leader Một/ }).click()

  const hrInput = dialog.getByRole('combobox', { name: 'Hành chính nhân sự' })
  await hrInput.click()
  await expect(hrInput).not.toHaveAttribute('placeholder', 'none')
  await page.getByRole('listbox', { name: 'Hành chính nhân sự' }).getByRole('option', { name: /HCNS Hai/ }).click()

  await dialog.getByRole('group', { name: 'Lý do' }).getByRole('button').first().click()
  await dialog.getByRole('button', { name: 'Gửi đơn', exact: true }).click()
  await expect.poll(() => sentBody).not.toBeNull()
  expect(sentBody).toMatchObject({ approver_uuid: 'app-1', hr_follower_uuid: 'hr-2' })
})
