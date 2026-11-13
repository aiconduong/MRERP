import { useState } from 'react'
import { api } from '../api'
import type { AccountCommandResponse, Employee, Team } from '../types'

export function HandoverAccountForm({ employee, teams, onChanged, onCancel }: {
  employee: Employee; teams: Team[]; onChanged: () => Promise<void>; onCancel: () => void
}) {
  const [form, setForm] = useState({ employee_code: '', display_name: '', ended_on: '', joined_on: '', team: '', note: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<AccountCommandResponse | null>(null)

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (busy || result) return
    setBusy(true); setError('')
    try {
      const response = await api.handoverAccount(employee.uuid, { ...form, team: form.team || null, expected_version: employee.version! })
      setResult(response)
      // Keep the one-time password visible even if refreshing the directory fails.
      await onChanged().catch(() => setError('Đã bàn giao. Danh sách chưa tải lại được; hãy lưu mật khẩu trước khi đóng.'))
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Không thể bàn giao tên đăng nhập.')
      await onChanged().catch(() => undefined)
    } finally { setBusy(false) }
  }

  return <section className="drawer-section" aria-label="Bàn giao tên đăng nhập">
    <h3>Bàn giao tên đăng nhập</h3>
    {error && <p className="alert alert--error" role="alert">{error}</p>}
    {result ? <>
      <p role="status">Đã tạo hồ sơ {result.employee.display_name} · {result.employee.employee_code}. Tên đăng nhập: <strong>{result.employee.username}</strong>.</p>
      <div className="temporary-password"><div><strong>Mật khẩu người mới — chỉ hiển thị lần này</strong><code>{result.temporary_password}</code></div><button className="secondary-button compact" onClick={() => navigator.clipboard.writeText(result.temporary_password ?? '')}>Sao chép mật khẩu mới</button></div>
      <p>Người mới có quyền Staff và cần đổi mật khẩu khi đăng nhập. Hồ sơ, lịch sử người cũ được giữ riêng.</p>
      <button className="secondary-button" onClick={onCancel}>Đã lưu thông tin</button>
    </> : <form onSubmit={submit}>
      <p>Tạo hồ sơ mới để dùng tên đăng nhập <strong>{employee.username}</strong>. Tài khoản người cũ sẽ đóng vĩnh viễn; lịch sử và quyền cũ không chuyển sang người mới.</p>
      <fieldset disabled={busy} style={{ border: 0, padding: 0, margin: 0 }}>
        <div className="form-grid">
          <label>Họ tên người mới<input required maxLength={160} value={form.display_name} onChange={e => setForm({ ...form, display_name: e.target.value })} /></label>
          <label>Mã nhân sự người mới<input required placeholder="MRE075" pattern="[Mm][Rr][Ee][0-9]+" maxLength={64} value={form.employee_code} onChange={e => setForm({ ...form, employee_code: e.target.value })} /><small>Mã riêng cho hồ sơ mới; tên đăng nhập vẫn giữ nguyên.</small></label>
          <label>Ngày nghỉ của người cũ<input type="date" required value={form.ended_on} onChange={e => setForm({ ...form, ended_on: e.target.value })} /></label>
          <label>Ngày gia nhập người mới<input type="date" required min={form.ended_on || undefined} value={form.joined_on} onChange={e => setForm({ ...form, joined_on: e.target.value })} /></label>
          <label>Team người mới<select value={form.team} onChange={e => setForm({ ...form, team: e.target.value })}><option value="">Gán sau</option>{teams.filter(t => t.is_active).map(t => <option key={t.uuid} value={t.uuid}>{t.name}</option>)}</select></label>
          <label className="span-2">Ghi chú bàn giao<textarea required maxLength={2000} value={form.note} onChange={e => setForm({ ...form, note: e.target.value })} /></label>
        </div>
        <button className="primary-button" type="submit">{busy ? 'Đang bàn giao…' : 'Tạo hồ sơ mới và bàn giao'}</button>{' '}
        <button className="secondary-button" type="button" onClick={onCancel}>Hủy</button>
      </fieldset>
    </form>}
  </section>
}
