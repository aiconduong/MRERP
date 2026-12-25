import { expect, test, type Page } from '@playwright/test'

const people = [
  { id: 'me', full_name: 'Demo Admin', username: 'demo', position: 'CEO', team_name: 'BackOffice' },
  { id: 'p1', full_name: 'Hà Linh', username: 'halinh', position: 'Leader', team_name: 'EDU' },
  { id: 'p2', full_name: 'Phạm Lan', username: 'phamlan', position: 'Nhân sự', team_name: 'EDU' },
  { id: 'p3', full_name: 'Trần Minh', username: 'tranminh', position: 'Kế toán', team_name: 'BackOffice' },
]

const employees = [
  { uuid: 'me', employee_code: 'MRE001', display_name: 'Demo Admin', team: 't1', team_uuid: 't1', team_name: 'BackOffice', position: 'CEO', rank: 'ceo', employment_status: 'official', is_team_leader: false, is_active: true, username: 'demo', groups: [] },
  { uuid: 'p1', employee_code: 'MRE010', display_name: 'Hà Linh', team: 't2', team_uuid: 't2', team_name: 'EDU', position: 'Leader', rank: 'leader', employment_status: 'official', is_team_leader: true, is_active: true, username: 'halinh', groups: [] },
  { uuid: 'p2', employee_code: 'MRE011', display_name: 'Phạm Lan', team: 't2', team_uuid: 't2', team_name: 'EDU', position: 'Ads', rank: 'leader', employment_status: 'official', is_team_leader: false, is_active: true, username: 'phamlan', groups: [] },
]

const fund = (uuid: string, name: string, amount: number, role = '') => ({
  uuid, name, amount, role, can_edit: true, status: 'active', note: '', photo: 'gift', photo_url: null,
  updated_at: '2026-12-24T03:00:00Z', updated_by_name: 'Demo Admin',
  keeper: { uuid: 'p1', employee_code: 'MRE010', display_name: 'Hà Linh', team_name: 'EDU' },
  budget: 0, period: 'month', source: 'company', teams: [], max_spend: 0,
})

async function setupMock(page: Page) {
  const calls: { method: string; path: string; body: string }[] = []
  let shares: { shared_with: string; permission: 'view' | 'edit'; full_name: string | null; username: string }[] = []
  let roleMembers: { employee_uuid: string; employee_code: string; display_name: string; team_name: string; via: 'profile' | 'extra' }[] = []
  let teamLeaders: Record<string, { id: number; team: string; leader: string; leader_name: string }[]> = { t1: [], t2: [] }

  await page.route('**/api/**', async (route) => {
    const req = route.request()
    const p = new URL(req.url()).pathname
    if (req.method() !== 'GET') {
      const body = req.postData() ?? ''
      calls.push({ method: req.method(), path: p, body })
      if (p === '/api/v1/docs/d1/share/') {
        const parsed = JSON.parse(body) as { user_id: string; permission: 'view' | 'edit' }
        const who = people.find((x) => x.id === parsed.user_id)
        shares = [...shares, { shared_with: parsed.user_id, permission: parsed.permission, full_name: who?.full_name ?? null, username: who?.username ?? '' }]
        return route.fulfill({
          json: {
            id: 'd1', title: 'Quy trình nội bộ', doc_type: 'richtext', visibility: 'shared', is_archived: 0,
            category_id: null, category_name: null, category_icon: null, category_color: null,
            folder_id: null, folder_name: null, created_by: 'me', author_name: 'Demo Admin',
            is_owner: 1, share_permission: 'edit', created_at: '2026-12-20T00:00:00Z', updated_at: '2026-12-24T00:00:00Z',
            content: '<p>Nội dung</p>', shares, team_shares: [],
          },
        })
      }
      if (p === '/api/v1/people/admin/grants/') {
        return route.fulfill({
          status: 201,
          json: {
            uuid: 'g1', employee: { uuid: 'p1', employee_code: 'MRE010', display_name: 'Hà Linh' },
            code: 'rewards_domain.manage_funds', label: 'Quản lý quỹ', module: 'Quỹ & Thưởng', sensitive: true,
            expires_on: null, note: 'Tạm quyền', status: 'active', granted_by_name: 'Demo Admin', created_at: '2026-12-25T00:00:00Z',
          },
        })
      }
      if (p === '/api/v1/people/admin/roles/ads/members/' && req.method() === 'PUT') {
        const parsed = JSON.parse(body) as { employee_uuid: string; on: boolean }
        const emp = employees.find((x) => x.uuid === parsed.employee_uuid)
        if (parsed.on && emp && !roleMembers.some((m) => m.employee_uuid === emp.uuid)) {
          roleMembers = [...roleMembers, { employee_uuid: emp.uuid, employee_code: emp.employee_code, display_name: emp.display_name, team_name: emp.team_name, via: 'extra' }]
        }
        return route.fulfill({ json: {} })
      }
      if (p === '/api/v1/people/teams/t2/leaders/' && req.method() === 'POST') {
        const parsed = JSON.parse(body) as { employee_uuid: string }
        const emp = employees.find((x) => x.uuid === parsed.employee_uuid)
        if (emp) teamLeaders = { ...teamLeaders, t2: [...teamLeaders.t2, { id: teamLeaders.t2.length + 1, team: 't2', leader: emp.uuid, leader_name: emp.display_name }] }
        return route.fulfill({ status: 201, json: { id: 1, team: 't2', leader: parsed.employee_uuid, leader_name: emp?.display_name ?? '' } })
      }
      return route.fulfill({ json: {} })
    }

    if (p === '/api/v1/auth/session/') {
      return route.fulfill({
        json: {
          authenticated: true, username: 'demo', display_name: 'Demo Admin', employee_code: 'MRE001', employee_uuid: 'me',
          capabilities: [
            'people_domain.view_people', 'people_domain.view_people_admin_panel', 'people_domain.manage_people_access',
            'people_domain.manage_organization', 'people_domain.manage_membership',
            'rewards_domain.view_rewards', 'feed_domain.view_post',
          ],
          product_entitlements: ['mrerp'],
        },
      })
    }
    if (p === '/api/v1/feed/highlights/') return route.fulfill({ json: { birthdays: [], newcomers: [] } })
    if (p === '/api/v1/docs/people/') return route.fulfill({ json: people })
    if (p === '/api/v1/docs/teams/') return route.fulfill({ json: [{ id: 't1', name: 'BackOffice' }, { id: 't2', name: 'EDU' }] })
    if (p === '/api/v1/docs/categories/') return route.fulfill({ json: [] })
    if (p === '/api/v1/docs/folders/') return route.fulfill({ json: [] })
    if (p === '/api/v1/docs/') {
      return route.fulfill({
        json: [{
          id: 'd1', title: 'Quy trình nội bộ', doc_type: 'richtext', visibility: 'private', is_archived: 0,
          category_id: null, category_name: null, category_icon: null, category_color: null,
          folder_id: null, folder_name: null, created_by: 'me', author_name: 'Demo Admin',
          is_owner: 1, share_permission: 'edit', created_at: '2026-12-20T00:00:00Z', updated_at: '2026-12-24T00:00:00Z',
        }],
      })
    }
    if (p === '/api/v1/docs/d1/') {
      return route.fulfill({
        json: {
          id: 'd1', title: 'Quy trình nội bộ', doc_type: 'richtext', visibility: 'private', is_archived: 0,
          category_id: null, category_name: null, category_icon: null, category_color: null,
          folder_id: null, folder_name: null, created_by: 'me', author_name: 'Demo Admin',
          is_owner: 1, share_permission: 'edit', created_at: '2026-12-20T00:00:00Z', updated_at: '2026-12-24T00:00:00Z',
          content: '<p>Nội dung</p>', shares, team_shares: [],
        },
      })
    }

    if (p === '/api/v1/rewards/wallet/') {
      return route.fulfill({
        json: {
          wallet: { balance: 100, held: 0, vnd: 100000, monthly: 50, opening: 100, next_on: '2027-01-01', given_this_month: 0 },
          receive: { balance: 100, held: 0, vnd: 100000 },
          give: { month: '2026-12', monthly: 50, used: 0, remaining: 50 },
          max_per_gift: 5, vnd_per_star: 1000, can_pay: false, sees_payments: false, sees_funds: true, manages_funds: true, sent: [], received: [],
        },
      })
    }
    if (p === '/api/v1/rewards/star-settings/') return route.fulfill({ json: { monthly_give: 50, max_per_gift: 5, vnd_per_star: 1000, opening_stars: 100 } })
    if (p === '/api/v1/rewards/redemptions/') return route.fulfill({ json: { count: 0, next: null, previous: null, results: [] } })
    if (['/api/v1/rewards/gifts/', '/api/v1/rewards/give-audience/'].includes(p)) return route.fulfill({ json: [] })
    if (p === '/api/v1/rewards/funds/') return route.fulfill({ json: [fund('f1', 'Quỹ hành chính', 2400000, 'admin'), fund('f2', 'Quỹ nguyên liệu', 350000, 'material')] })
    if (p === '/api/v1/rewards/funds/options/') return route.fulfill({ json: { people: [{ uuid: 'p1', employee_code: 'MRE010', display_name: 'Hà Linh', team_name: 'EDU' }, { uuid: 'p2', employee_code: 'MRE011', display_name: 'Phạm Lan', team_name: 'EDU' }], teams: [], can_edit: true } })

    if (p === '/api/v1/people/admin/overview/') return route.fulfill({ json: { working: 3, teams: 2, roles: 1, grants: 0 } })
    if (p === '/api/v1/people/access/') return route.fulfill({ json: [] })
    if (p === '/api/v1/people/audit/') return route.fulfill({ json: { count: 0, next: null, previous: null, results: [] } })
    if (p === '/api/v1/people/admin/grants/') return route.fulfill({ json: [] })
    if (p === '/api/v1/people/employees/') return route.fulfill({ json: { count: employees.length, next: null, previous: null, results: employees } })
    if (p === '/api/v1/people/teams/') return route.fulfill({ json: { count: 2, next: null, previous: null, results: [{ uuid: 't1', code: 'BO', name: 'BackOffice' }, { uuid: 't2', code: 'EDU', name: 'EDU' }] } })
    if (p === '/api/v1/people/teams/t1/leaders/') return route.fulfill({ json: teamLeaders.t1 })
    if (p === '/api/v1/people/teams/t2/leaders/') return route.fulfill({ json: teamLeaders.t2 })
    if (p === '/api/v1/people/admin/roles/ads/members/') return route.fulfill({ json: roleMembers })
    if (p === '/api/v1/people/admin/matrix/') {
      return route.fulfill({
        json: {
          adopted: true,
          version: 1,
          roles: [{ key: 'ads', label: 'Ads', kind: 'title', version: 1, members: roleMembers.length, cells: [] }],
          modules: ['Quỹ & Thưởng', 'Tài liệu'],
          rows: [
            { code: 'rewards_domain.manage_funds', label: 'Quản lý quỹ', module: 'Quỹ & Thưởng', sensitive: true, roles: {} },
            { code: 'docs_domain.manage', label: 'Quản lý tài liệu', module: 'Tài liệu', sensitive: false, roles: {} },
          ],
        },
      })
    }

    if (p === '/api/v1/feed/posts/') return route.fulfill({ json: { count: 0, next: null, previous: null, results: [] } })
    return route.fulfill({ status: 403, json: { detail: 'No fixture' } })
  })

  return calls
}

const fitsViewport = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)

test('company comboboxes: docs share, fund keeper & transfer, admin grant', async ({ page }) => {
  const calls = await setupMock(page)
  await page.setViewportSize({ width: 1366, height: 900 })
  await page.goto('/')

  // 1. Tài liệu: chia sẻ 2 người liên tiếp mà danh sách không đóng
  await page.getByRole('button', { name: 'Tài liệu', exact: true }).click()
  await page.getByText('Quy trình nội bộ').first().click()
  await page.getByRole('button', { name: /Chia sẻ/ }).first().click()
  const personInput = page.getByRole('combobox', { name: 'Tìm nhân viên để chia sẻ' })
  await personInput.click()
  const personList = page.getByRole('listbox', { name: 'Tìm nhân viên để chia sẻ' })
  await expect(personList).toBeVisible()
  await personList.getByRole('option', { name: /Hà Linh/ }).click()
  await expect(personList).toBeVisible()
  await personList.getByRole('option', { name: /Phạm Lan/ }).click()
  expect(calls.filter((c) => c.path === '/api/v1/docs/d1/share/').length).toBe(2)
  expect(await fitsViewport(page)).toBe(true)

  // 2. Quỹ: chọn người giữ quỹ & chuyển quỹ
  await page.goto('/')
  await page.getByRole('button', { name: 'Đánh giá & Đổi thưởng', exact: true }).click()
  await page.getByRole('button', { name: 'Quỹ', exact: true }).or(page.getByRole('tab', { name: 'Quỹ', exact: true })).first().click()
  await page.getByRole('button', { name: 'Thêm quỹ' }).click()
  const addDialog = page.getByRole('dialog', { name: 'Thêm quỹ' })
  const keeperInput = addDialog.getByRole('combobox', { name: 'Người giữ quỹ' })
  await keeperInput.fill('linh')
  await addDialog.getByRole('option', { name: /Hà Linh/ }).click()
  await expect(keeperInput).toHaveValue('Hà Linh')
  await addDialog.getByLabel(/Tên quỹ/).fill('Quỹ mới')
  await addDialog.getByRole('button', { name: 'Thêm quỹ' }).click()
  expect(calls.some((c) => c.path === '/api/v1/rewards/funds/' && c.method === 'POST')).toBe(true)

  await page.getByRole('button', { name: 'Chuyển tiền' }).click()
  const moveDialog = page.getByRole('dialog', { name: 'Chuyển tiền' })
  await moveDialog.getByRole('combobox', { name: /Từ quỹ/ }).click()
  await moveDialog.getByRole('option', { name: /Quỹ hành chính/ }).click()
  await moveDialog.getByRole('combobox', { name: /Sang quỹ/ }).click()
  await expect(moveDialog.getByRole('option', { name: /Quỹ hành chính/ })).toHaveCount(0)
  await moveDialog.getByRole('option', { name: /Quỹ nguyên liệu/ }).click()
  await moveDialog.getByLabel(/Số tiền/).fill('100000')
  await moveDialog.getByLabel(/Ghi chú/).fill('Bổ sung')
  await moveDialog.getByRole('button', { name: 'Chuyển', exact: true }).click()
  expect(calls.some((c) => c.path === '/api/v1/rewards/funds/transfer/' && c.method === 'POST')).toBe(true)

  // 3. Quản trị -> Ma trận phân quyền -> Quyền riêng: cấp 1 quyền cho 1 người
  await page.goto('/')
  await page.getByRole('button', { name: 'Quản trị hệ thống', exact: true }).click()
  await page.getByRole('tab', { name: 'Ma trận phân quyền' }).or(page.getByRole('button', { name: 'Ma trận phân quyền' })).first().click()
  await page.getByRole('tab', { name: 'Quyền riêng' }).or(page.getByRole('button', { name: 'Quyền riêng' })).first().click()
  await page.getByRole('button', { name: 'Cấp quyền riêng' }).click()
  await page.getByRole('combobox', { name: 'Nhân sự' }).fill('linh')
  await page.getByRole('option', { name: /Hà Linh/ }).click()
  await page.getByRole('combobox', { name: 'Quyền' }).click()
  await page.getByRole('option', { name: /⚠ Quản lý quỹ/ }).click()
  await page.getByRole('button', { name: 'Cấp quyền', exact: true }).click()
  const grantCall = calls.find((c) => c.path === '/api/v1/people/admin/grants/' && c.method === 'POST')
  expect(grantCall).toBeTruthy()
  expect(JSON.parse(grantCall!.body)).toMatchObject({ employee_uuid: 'p1', code: 'rewards_domain.manage_funds' })

  await page.setViewportSize({ width: 375, height: 812 })
  expect(await fitsViewport(page)).toBe(true)
})

test('overlay z-index & two-step Esc: MembersDrawer and TeamSettings Leader picker', async ({ page }) => {
  const calls = await setupMock(page)
  await page.setViewportSize({ width: 1366, height: 900 })
  await page.goto('/')

  // 1. Ma trận phân quyền -> ngăn kiêm nhiệm: thêm 2 người liên tiếp bằng chuột, Esc 2 lần
  await page.getByRole('button', { name: 'Quản trị hệ thống', exact: true }).click()
  await page.getByRole('tab', { name: 'Ma trận phân quyền' }).or(page.getByRole('button', { name: 'Ma trận phân quyền' })).first().click()
  await page.getByRole('button', { name: /0 người/ }).first().click()
  const drawer = page.getByRole('dialog', { name: 'Ads' })
  await expect(drawer).toBeVisible()
  const extraInput = drawer.getByRole('combobox', { name: 'Thêm người kiêm nhiệm' })
  await extraInput.click()
  const extraList = page.getByRole('listbox', { name: 'Thêm người kiêm nhiệm' })
  await expect(extraList).toBeVisible()
  const before = await extraInput.boundingBox()
  await extraList.getByRole('option', { name: /Hà Linh/ }).click()
  await expect(extraList).toBeVisible()
  await expect(extraInput).toBeFocused()
  await extraList.getByRole('option', { name: /Phạm Lan/ }).click()
  const after = await extraInput.boundingBox()
  expect(Math.abs((after?.y ?? 0) - (before?.y ?? 0))).toBeLessThanOrEqual(2)
  expect(calls.filter((c) => c.path === '/api/v1/people/admin/roles/ads/members/' && c.method === 'PUT').length).toBe(2)

  await page.keyboard.press('Escape')
  await expect(extraList).toBeHidden()
  await expect(drawer).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(drawer).toBeHidden()

  // 2. Nhân sự -> Sơ đồ tổ chức -> Cài đặt Team EDU -> Chọn Leader cho EDU
  await page.getByRole('button', { name: 'Nhân sự', exact: true }).click()
  await page.getByRole('tab', { name: 'Sơ đồ tổ chức' }).or(page.getByRole('button', { name: 'Sơ đồ tổ chức' })).first().click()
  await page.getByRole('button', { name: 'Cài đặt Team EDU' }).click()
  const teamDialog = page.getByRole('dialog', { name: 'Cài đặt Team EDU' })
  await expect(teamDialog).toBeVisible()
  const leaderInput = teamDialog.getByRole('combobox', { name: 'Chọn Leader cho EDU' })
  await leaderInput.click()
  const leaderList = page.getByRole('listbox', { name: 'Chọn Leader cho EDU' })
  await expect(leaderList).toBeVisible()
  await leaderList.getByRole('option', { name: /Hà Linh/ }).click()
  await expect(leaderInput).toHaveValue('Hà Linh')
  await teamDialog.getByRole('button', { name: 'Gán Leader' }).click()
  expect(calls.some((c) => c.path === '/api/v1/people/teams/t2/leaders/' && c.method === 'POST')).toBe(true)

  await leaderInput.click()
  await expect(leaderList).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(leaderList).toBeHidden()
  await expect(teamDialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(teamDialog).toBeHidden()
})
