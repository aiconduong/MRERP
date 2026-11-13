import { useState } from 'react'
import { api } from '../api'

export function RequiredPasswordChange({ onDone, onLogout }: { onDone: () => Promise<void>; onLogout: () => Promise<void> }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  return <main className="boot-screen"><form className="login-card" onSubmit={async event => {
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
    <h1>Đổi mật khẩu lần đầu</h1>
    <label>Mật khẩu hiện tại<input name="current_password" type="password" autoComplete="current-password" required /></label>
    <label>Mật khẩu mới<input name="new_password" type="password" autoComplete="new-password" required minLength={8} /></label>
    <label>Nhập lại mật khẩu mới<input name="confirm_password" type="password" autoComplete="new-password" required minLength={8} /></label>
    {error && <p role="alert">{error}</p>}
    <button className="primary-button" disabled={busy}>Lưu mật khẩu</button>
    <button type="button" disabled={busy} onClick={() => { void onLogout() }}>Đăng xuất</button>
  </form></main>
}
