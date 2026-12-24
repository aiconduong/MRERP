import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { PermissionGrants } from '../../src/admin/PermissionGrants'
import { PayrollEditModal } from '../../src/payroll/PayrollEditModal'
import type { PayrollRow } from '../../src/payroll/api'
import { EmployeeDrawer } from '../../src/people/EmployeeDrawer'
import { Select } from '../../src/ui/kit'
import '../../src/theme/tailwind.css'

export function Fixture() {
  const [value, setValue] = useState<string | number>(-1)
  const [change, setChange] = useState('')
  return <dialog ref={node => { if (node && !node.open) node.showModal() }} aria-label="Bộ lọc">
    <div className="tw grid gap-3 p-3">
      <label>Kỳ báo cáo
        <Select id="period" title="Đổi kỳ báo cáo" className="max-w-28" value={value}
          onChange={({ target, currentTarget }) => {
            setValue(target.value)
            setChange(JSON.stringify([target.value, currentTarget.value]))
          }}>
          <option>Khoảng thời gian dài đang được chọn</option>
          <>
            {value === 'optional' && <option>Đã ẩn</option>}
            {null}
            <option value={2} disabled>Tháng {2}</option>
            <optgroup label="Kỳ tháng">
              {[3, 4].map(month => <option key={month} value={month}>Tháng {month}</option>)}
              <option value={3}>Kỳ tháng 3</option>
            </optgroup>
          </>
        </Select>
      </label>
      <Select disabled aria-label="Bộ lọc bị khóa" value="" onChange={() => {}}>
        <option value="">Không khả dụng</option>
      </Select>
      <output aria-label="Dữ liệu thay đổi">{change}</output>
    </div>
  </dialog>
}

const requiredFields = ['Người duyệt', 'Hành chính nhân sự', 'Nhân sự']

export function RequiredFixture() {
  const [values, setValues] = useState<Record<string, string>>({})
  const [invalid, setInvalid] = useState(0)
  return <form className="tw grid gap-3 p-3" onInvalid={() => setInvalid(count => count + 1)} onSubmit={event => {
    event.preventDefault()
    void fetch('/api/v1/test/required-select/', { method: 'POST', body: JSON.stringify(values) })
  }}>
    {requiredFields.map(label => <label key={label}>{label}
      <Select aria-label={label} required value={values[label] ?? ''} onChange={event => setValues({ ...values, [label]: event.target.value })}>
        <option value="">Chưa chọn</option>
        <option value="emp">Nhân viên QA</option>
      </Select>
    </label>)}
    <button type="submit">Gửi</button>
    <output aria-label="Lỗi bắt buộc">{invalid}</output>
  </form>
}

const payrollRow: PayrollRow = {
  employee_uuid: 'emp', code: 'QA01', name: 'Nhân viên QA', title: '', department: 'Alpha', block: '', market: '',
  joined_on: null, official_on: null, standard: 26, days_official: 0, days_probation: 0, days_t3: 0, late_count: 0,
  base_salary: 0, byDays: 0, trial: 0, first3: 0, responsibility_allowance: 0, other_allowance: 0, phone_allowance: 0,
  kpi_win: 0, kpi_ads: 0, bonus_holiday: 0, bonus_week_month: 0, bonus_quarter: 0, add_other: 0, add_other_reason: '',
  gross: 0, bhxh_enabled: false, bhxh_salary: 0, bhxh: 0, late_fine: 0, minus_other: 0, minus_other_reason: '',
  reduce_85: false, reduce_reason: '', net: 0, paid: 0, due: 0, company_transfer: 0, cash: 0, bank: 0,
  payment_method: 'transfer', note: '', auto: { days_official: 0, days_probation: 0, days_t3: 0, late_count: 0, company_transfer: 0 },
}

export function FixtureApp() {
  const [open, setOpen] = useState(true)
  const view = new URLSearchParams(location.search).get('view')
  if (view === 'grants') return <main className="tw p-4"><PermissionGrants canEdit ownId="me"/></main>
  if (view === 'required') return <RequiredFixture/>
  if (!open) return null
  if (view === 'payroll') return <PayrollEditModal row={payrollRow} month="2026-12" locked={false}
    onClose={() => setOpen(false)} onProfileSaved={async () => {}} onEntrySaved={() => {}}/>
  if (view === 'drawer') return <EmployeeDrawer
    employee={{ uuid: 'emp', employee_code: 'QA01', display_name: 'Nhân viên QA', job_title: '', team: null, team_name: null }}
    teams={[{ uuid: 'alpha', code: 'A', name: 'Alpha', is_active: true, leader_count: 0 }]}
    canEdit={false} canPromote={false} canManageMembership onClose={() => setOpen(false)} onChanged={async () => {}}/>
  return <Fixture/>
}

createRoot(document.getElementById('root')!).render(<FixtureApp/>)
