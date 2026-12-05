import { useState } from 'react'
import type { FormEvent } from 'react'
import { api, request } from '../api'
import type { Employee, Team } from '../types'
import { AppIcon } from '../components/AppIcon'

export function CreateEmployeeModal({ onClose, onCreated, teams = [] }: { onClose: () => void; onCreated: (employee: Employee) => Promise<void>; teams?: Team[] }) {
  const [form, setForm] = useState({ employee_code: '', create_account: true, username: '' })
  // Plan approved 20/11/2026: a former employee (left, never had a profile) is recorded with no account so reports keep their costs.
  const [mode, setMode] = useState<'new' | 'archived'>('new')
  const [archived, setArchived] = useState({ employee_code: '', display_name: '', team: '', job_title: '', left_on: '' })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      if (mode === 'archived') {
        if (!archived.team) throw new Error('Chọn Team.')
        await onCreated(await request<Employee>('/api/v1/people/employees/archived/', { method: 'POST', body: JSON.stringify({ ...archived, employee_code: archived.employee_code.trim().toUpperCase() }) }))
        return
      }
      await onCreated(await api.createEmployee({ ...form, username: form.employee_code.trim().toUpperCase() }))
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Không thể tạo nhân sự.')
    } finally {
      setBusy(false)
    }
  }

  return <div className="modal-backdrop pp-modal-backdrop" onMouseDown={onClose}><form className="modal pp-modal" aria-label="Thêm nhân sự" onSubmit={submit} onMouseDown={(event) => event.stopPropagation()}>
    <div className="modal-head"><div><h2>{mode === 'archived' ? 'Hồ sơ đã nghỉ (lưu trữ)' : 'Thêm nhân sự thử việc'}</h2></div><button type="button" className="pp-icon-btn" aria-label="Đóng" onClick={onClose}><AppIcon name="close" /></button></div>
    <div className="pp-tabs pp-tabs--pill" role="group" aria-label="Loại hồ sơ"><button type="button" aria-pressed={mode === 'new'} className={mode === 'new' ? 'active' : ''} onClick={() => { setMode('new'); setError('') }}>Nhân sự mới</button><button type="button" aria-pressed={mode === 'archived'} className={mode === 'archived' ? 'active' : ''} onClick={() => { setMode('archived'); setError('') }}>Hồ sơ đã nghỉ (lưu trữ)</button></div>
    {mode === 'archived' ? <>
      <p className="muted">Dành cho người đã nghỉ nhưng chưa từng có hồ sơ, để báo cáo giữ đúng chi phí của họ. Không tạo tài khoản, không cấp quyền. Mã nhân sự giữ vĩnh viễn: người nghỉ thì mã bị xóa sổ, không cấp cho người khác.</p>
      <label>Mã nhân sự<input placeholder="VD: MRE020" value={archived.employee_code} onChange={(event) => setArchived({ ...archived, employee_code: event.target.value })} required /></label>
      <label>Họ tên<input value={archived.display_name} onChange={(event) => setArchived({ ...archived, display_name: event.target.value })} required /></label>
      <label>Team<select value={archived.team} onChange={(event) => setArchived({ ...archived, team: event.target.value })} required><option value="">Chọn Team</option>{teams.map((team) => <option key={team.uuid} value={team.uuid}>{team.name}</option>)}</select></label>
      <label>Chức danh<input placeholder="VD: Ads Google" value={archived.job_title} onChange={(event) => setArchived({ ...archived, job_title: event.target.value })} /></label>
      <label>Ngày nghỉ<input type="date" value={archived.left_on} onChange={(event) => setArchived({ ...archived, left_on: event.target.value })} required /></label>
      <label>Trạng thái<input value="Nghỉ việc · không tài khoản" disabled /></label>
    </> : <>
    <p className="muted">Employee luôn được tạo ở trạng thái Thử việc. Nếu tạo account, hệ thống sinh mật khẩu tạm và chỉ hiển thị một lần.</p>
    <label>Mã nhân sự<input placeholder="VD: MRE001" value={form.employee_code} onChange={(event) => setForm({ ...form, employee_code: event.target.value })} required /></label>
    <label className="checkbox-row"><input type="checkbox" checked={form.create_account} onChange={(event) => setForm({ ...form, create_account: event.target.checked })} /><span><strong>Tạo tài khoản đăng nhập</strong><small>Bỏ chọn nếu hiện tại chỉ cần tạo hồ sơ nhân sự.</small></span></label>
    {form.create_account && <label>Tài khoản<input value={form.employee_code.trim().toUpperCase()} readOnly /></label>}
    <label>Trạng thái<input value="Thử việc" disabled /></label>
    </>}
    {error && <div className="alert alert--error">{error}</div>}
    <div className="modal-actions"><button type="button" className="secondary-button" onClick={onClose}>Hủy</button><button className="primary-button" disabled={busy}>{busy ? 'Đang tạo…' : mode === 'archived' ? 'Lưu hồ sơ' : form.create_account ? 'Tạo tài khoản + Employee' : 'Tạo Employee'}</button></div>
  </form></div>
}
