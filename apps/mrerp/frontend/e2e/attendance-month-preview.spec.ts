import { expect, test } from '@playwright/test'
import { pickOption } from './helpers/dropdown'

// Route all API traffic to synthetic fixtures: this suite never changes a real HR draft.
for (const width of [1440, 390]) {
  test(`month preview groups, Team filters and whole-file import (${width}px)`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 1000 })
    const teams = [{ uuid: 'team-a', name: 'Alpha', code: 'A' }, { uuid: 'team-b', name: 'Beta', code: 'B' }]
    const names = ['Nhân sự Alpha', 'Nhân sự Beta', 'Nhân sự chưa khớp', 'Nhân sự thiếu tổng HR']
    const options = names.map((name, i) => ({ uuid: `person-${i}`, code: `MRE00${i + 1}`, name, team: i === 0 ? 'Alpha' : 'Beta' }))
    const days = [{ date: '2026-09-01', hr_daily_mark:'P', workdays: '1', timing: { first_in: '08:04', last_out: '17:29', late_minutes: '1', early_minutes: '1', missing_punch: false } }]
    const draft = {
      uuid: 'draft', month: '2026-09', filename: 'bang-cong-kiem-thu.xlsx',
      mappings: { '001': 'person-0', '002': 'person-1', '004': 'person-3' }, saved_mappings: {}, existing_days: {}, employee_options: options,
      source: { format: 'hr-month-v1', errors: [], warnings: [],
        employees: names.map((name, i) => ({ code: `00${i + 1}`, name, rows: days, summary_row: i === 3 ? null : `row-${i}` })),
        summary_options: names.map((name, i) => ({ max_workdays:'26',credited_workdays:'24.5',row: `row-${i}`, name, workdays: '24.5', leave_days: '1.5', late_days:2, early_days:0, hr_daily_marks:{'2026-09-01':'P'} })),
      },
    }
    let uploaded = false, committed = false, failNextCommit = true
    let commitBody: Record<string, unknown> | undefined
    let uploadBody = ''
    const baseSummary={workdays:'24.5',leave_days:'1.5',late_days:2,early_days:0}
    const overrides:Record<string,unknown>={}
    let editBody:Record<string,unknown>|undefined
    await page.route('**/api/**', async route => {
      const url = new URL(route.request().url())
      const path = url.pathname
      let data: unknown
      if (path.endsWith('/team-boards/options/')) data = { teams, can_publish: true, periods: [{ key: 'month', label: 'Cả tháng', file_kind: 'sheet' }] }
      else if (path.endsWith('/team-boards/') || path.endsWith('/team-boards/roster/')) data = []
      else if (path.endsWith('/actual-attendance/')) data = { can_edit_summary:true, employees: committed ? options.map((p, i) => ({ ...p, team_uuid: i === 0 ? 'team-a' : 'team-b', days, max_workdays:'26', totals: { workdays: '1' }, has_hr_month_summary: true, hr_month_total: '24.5', hr_leave_days: '1.5',month_summary:{...baseSummary,...(i===0?overrides:{})},summary_source:baseSummary,summary_revision:editBody?'revision-2':'revision-1',summary_overridden_fields:i===0?Object.keys(overrides):[],summary_edit:editBody?{actor_name:'HR mẫu',reason:'Đối chiếu nguồn HR',at:'2026-10-22T04:00:00Z'}:{} })) : [] }
      else if (path.endsWith('/month-summary/')) {editBody=route.request().postDataJSON();for(const [key,value] of Object.entries(editBody?.changes as Record<string,unknown>)){if(value===null)delete overrides[key];else overrides[key]=value}data={}}
      else if (path.endsWith('/attendance-imports/pending/')) data = uploaded && !committed ? [draft] : []
      else if (path.endsWith('/attendance-imports/preview/')) { uploaded = true; uploadBody = route.request().postData() ?? ''; data = draft }
      else if (path.endsWith('/attendance-imports/draft/commit/')) { if(failNextCommit){failNextCommit=false; await route.fulfill({status:400,json:{detail:'Không nhập được. Hãy kiểm tra liên kết HR.'}});return} commitBody = route.request().postDataJSON(); committed = true; data = {} }
      else throw new Error(`Unexpected API call: ${path}`)
      await route.fulfill({ json: data })
    })
    await page.route('**/attendance-preview-harness', route => route.fulfill({ contentType: 'text/html', body: `
      <html lang="vi"><head><meta name="viewport" content="width=device-width,initial-scale=1" /></head><body><div id="root"></div>
      <script type="module">
        import RefreshRuntime from '/@react-refresh'; RefreshRuntime.injectIntoGlobalHook(window);
        window.$RefreshReg$ = () => {}; window.$RefreshSig$ = () => type => type; window.__vite_plugin_react_preamble_installed__ = true;
        const {default: React} = await import('/node_modules/.vite/deps/react.js');
        const {default: ReactDOM} = await import('/node_modules/.vite/deps/react-dom_client.js');
        await import('/src/index.css'); await import('/src/App.css'); await import('/src/theme/tailwind.css');
        const {UnifiedAttendance} = await import('/src/leave/UnifiedAttendance.tsx');
        ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(UnifiedAttendance, {session: {employee_uuid: 'person-1', capabilities: ['leave_domain.import_attendance', 'leave_domain.view_company_attendance']}}));
      </script></body></html>` }))
    await page.goto('/attendance-preview-harness')
    await page.getByLabel('Tháng bảng công Team').fill('2026-09')
    await expect(page.getByLabel('Team bảng công', { exact: true })).toBeEnabled()
    await pickOption(page, 'Team bảng công', 'Beta')
    await page.getByLabel('Nhập Excel công tháng').setInputFiles({ name: 'test.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from('API-mocked fixture') })
    const unmatched = page.locator('section[aria-labelledby="attendance-unmatched-heading"]')
    const matched = page.locator('section[aria-labelledby="attendance-matched-heading"]')
    await expect(unmatched.getByRole('button', { name: names[2], exact: true })).toBeVisible()
    await expect(page.getByLabel('Ghép tổng HR 003')).toHaveCount(0)
    await expect(matched.locator('tbody tr')).toHaveCount(2)
    await expect(page.getByRole('button', { name: 'Nhập 2 người đã ghép', exact: true })).toBeEnabled()
    await page.screenshot({ path: testInfo.outputPath(`preview-initial-${width}.png`), fullPage: true })
    expect(uploadBody).not.toContain('name="team_uuid"')
    await matched.getByRole('button', {name:'Sửa ghép'}).first().click()
    await expect(page.getByRole('button', {name:'Nhập 1 người đã ghép',exact:true})).toBeEnabled()
    await expect(unmatched.getByLabel('Ghép nhân sự 001')).toHaveText(`${names[0]} · MRE001 · Alpha`)
    await unmatched.getByRole('button', {name:'Xong',exact:true}).click()
    await expect(matched.locator('tbody tr')).toHaveCount(2)
    await pickOption(page, page.getByLabel('Team xem trước'), 'Alpha')
    await expect(matched.locator('tbody tr')).toHaveCount(1)
    await expect(unmatched.locator('tbody tr')).toHaveCount(2)
    await page.getByLabel('Tìm người ghép 003').fill('nhan su chua khop')
    await page.getByLabel('Ghép nhân sự 003').click()
    await expect(page.getByRole('listbox').getByRole('option')).toHaveCount(2)
    await page.keyboard.press('Escape')
    await page.getByLabel('Tìm người ghép 003').fill('MRE003')
    await page.getByLabel('Ghép nhân sự 003').click()
    await expect(page.getByRole('listbox').getByRole('option')).toHaveCount(2)
    await page.keyboard.press('Escape')
    await pickOption(page, 'Ghép nhân sự 003', `${names[2]} · MRE003 · Beta`)
    await expect(page.getByLabel('Team xem trước')).toBeFocused()
    await expect(page.getByRole('heading', { name: 'HR cần ghép 1', exact: true })).toBeVisible()
    await pickOption(page, 'Team bảng công', 'Alpha')
    await expect(page.getByLabel('Team xem trước')).toHaveText('Alpha')
    await pickOption(page, page.getByLabel('Team xem trước'), 'Beta')
    await expect(matched.locator('tbody tr')).toHaveCount(2)
    await expect(page.getByLabel('Ghép nhân sự 003')).toHaveCount(0)
    await expect(unmatched.getByText('Chưa đủ điều kiện nhập: thiếu dòng tổng HR.')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Nhập 3 người đã ghép', exact: true })).toBeEnabled()
    await page.screenshot({ path: testInfo.outputPath(`preview-${width}.png`), fullPage: true })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.getByRole('button', {name:'Nhập 3 người đã ghép',exact:true}).click()
    await expect(page.locator('.attendance-confirm').getByRole('alert')).toHaveText('Không nhập được. Hãy kiểm tra liên kết HR.')
    await expect(page.getByLabel('Ghép nhân sự 003')).toHaveCount(0)
    await pickOption(page, 'Ghép tổng HR 004', /Nhân sự thiếu tổng HR · công/)
    await page.getByLabel('Tìm nhân sự').fill(names[2])
    await expect(matched.locator('tbody tr')).toHaveCount(1)
    await page.getByRole('button', { name: names[2], exact: true }).click()
    await expect(page.getByRole('complementary')).toContainText('Muộn: 2 ngày · Sớm: 0 ngày')
    await expect(page.getByRole('complementary')).toContainText('Nghỉ phép · tính 1 công')
    await expect(page.getByRole('complementary')).toContainText('Tối đa 26 công/tháng')
    await page.getByRole('button', { name: 'Đóng chi tiết' }).click()
    await page.getByLabel('Tìm nhân sự').fill('')
    await page.getByRole('button', { name: 'Nhập 4 người đã ghép', exact: true }).click()
    expect(commitBody?.selected_codes).toEqual(['001', '002', '003', '004'])
    expect(commitBody).not.toHaveProperty('team_uuid')
    await expect(page.getByRole('button', { name: names[0], exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: names[1], exact: true })).toHaveCount(0)
    await pickOption(page, 'Team bảng công', 'Beta')
    await expect(page.getByRole('button', { name: names[1], exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: names[0], exact: true })).toHaveCount(0)
    await pickOption(page, 'Team bảng công', 'Alpha')
    await page.getByRole('button',{name:`Sửa công ${names[0]}`,exact:true}).click()
    const editor=page.getByRole('form',{name:'Chỉnh số liệu công tháng'})
    await expect(editor.getByLabel('Số công',{exact:true})).toHaveAttribute('max','26')
    await editor.getByLabel('Số công',{exact:true}).fill('27')
    expect(await editor.getByLabel('Số công',{exact:true}).evaluate((node:HTMLInputElement)=>node.validity.rangeOverflow)).toBe(true)
    await editor.getByLabel('Số công',{exact:true}).fill('23.5')
    await editor.getByLabel('Số ngày muộn',{exact:true}).fill('0')
    await editor.getByLabel('Lý do chỉnh sửa').fill('Đối chiếu nguồn HR')
    await page.screenshot({path:testInfo.outputPath(`editor-${width}.png`),fullPage:true})
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
    await editor.getByRole('button',{name:'Lưu chỉnh sửa',exact:true}).click()
    await expect(page.getByText('Đã lưu chỉnh sửa công tháng và lịch sử.',{exact:true})).toBeVisible()
    expect(editBody?.changes).toEqual({workdays:'23.5',late_days:'0'})
    await page.getByRole('button',{name:`Sửa công ${names[0]}`,exact:true}).click()
    await expect(editor.getByLabel('Số công',{exact:true})).toHaveValue('23.5')
    await expect(editor.getByLabel('Số ngày muộn',{exact:true})).toHaveValue('0')
    await editor.getByRole('button',{name:'Dùng nguồn HR · Số ngày muộn',exact:true}).click()
    await editor.getByLabel('Lý do chỉnh sửa').fill('Trả về bảng HR')
    await editor.getByRole('button',{name:'Lưu chỉnh sửa',exact:true}).click()
    await expect(editor).toHaveCount(0)
    expect(editBody?.changes).toEqual({late_days:null})
  })
}
