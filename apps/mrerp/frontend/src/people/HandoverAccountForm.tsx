import { useState } from 'react'
import { api } from '../api'
import type { AccountCommandResponse, Employee, Team } from '../types'
import { alert, btn, card, cx, field } from '../ui/tw'
import { Combobox } from '../ui/combobox'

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

  const L = field.label, I = field.input
  return <section aria-label="Bàn giao tên đăng nhập" className={cx(card, 'grid gap-3 p-4 text-sm text-ink-2')}>
    <h3 className="text-sm font-semibold text-ink">Bàn giao tên đăng nhập</h3>
    {error && <p className={alert.error} role="alert">{error}</p>}
    {result ? <>
      <p role="status">Đã tạo hồ sơ {result.employee.display_name} · {result.employee.employee_code}. Tên đăng nhập: <strong className="text-ink">{result.employee.username}</strong>.</p>
      <div className="temporary-password flex flex-wrap items-center justify-between gap-3 rounded-md border border-warning/30 bg-warning-transparent p-3"><div className="grid gap-1"><strong className="text-[13px] font-semibold text-ink">Mật khẩu người mới — chỉ hiển thị lần này</strong><code className="font-mono text-base font-semibold text-ink">{result.temporary_password}</code></div><button className={btn.sm} onClick={() => navigator.clipboard.writeText(result.temporary_password ?? '')}>Sao chép mật khẩu mới</button></div>
      <p>Người mới vào với quyền Staff và phải đổi mật khẩu.</p>
      <button className={cx(btn.light, 'justify-self-start')} onClick={onCancel}>Đã lưu thông tin</button>
    </> : <form onSubmit={submit} className="grid gap-3">
      <p>Tạo hồ sơ mới để dùng tên đăng nhập <strong className="text-ink">{employee.username}</strong>. Tài khoản người cũ sẽ đóng vĩnh viễn; lịch sử và quyền cũ không chuyển sang người mới.</p>
      <fieldset disabled={busy} className="grid gap-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className={L}>Họ tên người mới<input className={I} required maxLength={160} value={form.display_name} onChange={e => setForm({ ...form, display_name: e.target.value })} /></label>
          <label className={L}>Mã nhân sự người mới<input className={I} required placeholder="MRE075" pattern="[Mm][Rr][Ee][0-9]+" maxLength={64} value={form.employee_code} onChange={e => setForm({ ...form, employee_code: e.target.value })} /><small className={field.hint}>Mã riêng cho hồ sơ mới; tên đăng nhập vẫn giữ nguyên.</small></label>
          <label className={L}>Ngày nghỉ của người cũ<input className={I} type="date" required value={form.ended_on} onChange={e => setForm({ ...form, ended_on: e.target.value })} /></label>
          <label className={L}>Ngày gia nhập người mới<input className={I} type="date" required min={form.ended_on || undefined} value={form.joined_on} onChange={e => setForm({ ...form, joined_on: e.target.value })} /></label>
          <label className={L}>Team người mới<Combobox
            aria-label="Team người mới"
            placeholder="Gán sau"
            display={form.team ? (teams.find((t) => t.uuid === form.team)?.name ?? '') : ''}
            className={cx(field.select, 'pr-8 pl-9')}
            value={form.team || 'none'}
            groups={[{
              label: 'Team',
              options: [
                { value: 'none', label: 'Gán sau' },
                ...teams.filter(t => t.is_active).map(t => ({ value: t.uuid, label: t.name, keywords: t.code })),
              ],
            }]}
            onValueChange={(val) => setForm({ ...form, team: val === 'none' || !val ? '' : val })}
          /></label>
          <label className={cx(L, 'sm:col-span-2')}>Ghi chú bàn giao<textarea className={field.textarea} required maxLength={2000} value={form.note} onChange={e => setForm({ ...form, note: e.target.value })} /></label>
        </div>
        <span className="flex gap-2"><button className={btn.primary} type="submit">{busy ? 'Đang bàn giao…' : 'Tạo hồ sơ mới và bàn giao'}</button><button className={btn.light} type="button" onClick={onCancel}>Hủy</button></span>
      </fieldset>
    </form>}
  </section>
}
