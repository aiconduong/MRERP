import { useState } from 'react'
import { api } from '../api'
import { AppIcon } from './AppIcon'
import { Button, control } from '../ui/kit'

const label = 'grid gap-1.5 text-[13px] font-medium text-ink'

export function RequiredPasswordChange({ onDone, onLogout }: { onDone: () => Promise<void>; onLogout: () => Promise<void> }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  return <main className="tw grid min-h-dvh place-items-center bg-canvas px-4 py-10"><form className="grid w-full max-w-[420px] animate-pop-in gap-4 rounded-2xl border border-line bg-surface p-7 shadow-pop max-sm:p-5" onSubmit={async event => {
    event.preventDefault()
    const form = event.currentTarget
    const values = new FormData(form)
    const password = String(values.get('new_password') || '')
    if (password !== values.get('confirm_password')) { setError('Mật khẩu nhập lại chưa khớp.'); return }
    setBusy(true); setError('')
    try { await api.changeOwnPassword(String(values.get('current_password') || ''), password); form.reset(); await onDone() }
    catch (e) { setError(e instanceof Error ? e.message : 'Chưa đổi được mật khẩu.') }
    finally { setBusy(false) }
  }}>
    <div className="grid gap-3">
      <span className="grid size-11 place-items-center rounded-full bg-warning-transparent text-warning ring-8 ring-warning-transparent/50" aria-hidden="true"><AppIcon name="lock" size={20}/></span>
      <div className="grid gap-1">
        <h1 className="text-xl font-semibold tracking-[-0.01em] text-ink">Đổi mật khẩu lần đầu</h1>
        <p className="text-sm text-ink-2">Tài khoản đang dùng mật khẩu tạm. Đặt mật khẩu riêng để tiếp tục.</p>
      </div>
    </div>
    <label className={label}>Mật khẩu hiện tại<input className={control} name="current_password" type="password" autoComplete="current-password" required /></label>
    <label className={label}>Mật khẩu mới<input className={control} name="new_password" type="password" autoComplete="new-password" required minLength={8} /></label>
    <label className={label}>Nhập lại mật khẩu mới<input className={control} name="confirm_password" type="password" autoComplete="new-password" required minLength={8} /></label>
    {error && <p role="alert" className="rounded-ctl border border-danger/20 bg-danger-transparent px-3.5 py-2.5 text-sm text-danger">{error}</p>}
    <div className="mt-1 grid gap-2">
      <Button type="submit" variant="primary" size="lg" busy={busy}>Lưu mật khẩu</Button>
      <Button variant="ghost" disabled={busy} onClick={() => { void onLogout() }}>Đăng xuất</Button>
    </div>
  </form></main>
}
