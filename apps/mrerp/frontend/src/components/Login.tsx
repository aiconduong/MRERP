import { useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { api } from '../api'
import type { Session } from '../types'
import './login-password.css'
import { ChristmasBackdrop, isChristmasSeason } from './ChristmasBackdrop'

export function Login({ onLogin, session }: { onLogin: (session: Session) => void; session?: Session | null }) {
  const oidc = session?.auth_method === 'oidc'
  const errorCode = new URLSearchParams(window.location.search).get('login_error')
  const oidcError = errorCode === 'unavailable' ? 'Dịch vụ đăng nhập chưa kết nối được. Vui lòng thử lại.' : errorCode === 'logout_incomplete' ? 'Đã đăng xuất ERP. Chưa xác nhận được đăng xuất dịch vụ đăng nhập.' : errorCode ? 'Chưa đăng nhập được. Thử lại hoặc liên hệ HR kiểm tra tài khoản.' : ''
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const passwordInput = useRef<HTMLInputElement>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget as HTMLFormElement)
    const submittedUsername = String(fields.get('username') ?? '').trim()
    const submittedPassword = String(fields.get('password') ?? '')
    if (!submittedUsername || !submittedPassword) {
      setError(!submittedUsername ? 'Vui lòng nhập mã nhân sự.' : 'Vui lòng nhập mật khẩu.')
      return
    }
    setLoading(true)
    setError('')
    try {
      onLogin(await api.login(submittedUsername, submittedPassword))
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Không thể đăng nhập.')
    } finally {
      setLoading(false)
    }
  }

  // UI overhaul phase 1 (user approved 02/12/2026): one plain sign-in form; no marketing panel.
  const xmas = isChristmasSeason()
  return <main className={`login-shell clean-login${xmas ? ' clean-login--xmas' : ''}`}>
    {xmas && <ChristmasBackdrop />}
    <section className="login-card-wrap">
      <div className="clean-login-brand"><img src="/brand/mr-ecom-logo.png" alt="" /><strong>MR ECOM</strong></div>
      {oidc ? <section className="login-card" aria-label="Đăng nhập tài khoản công ty">
        <h2>Đăng nhập</h2>
        <p>Dùng tài khoản do công ty cấp.</p>
        {oidcError && <div className="alert alert--error" role="alert">{oidcError}</div>}
        <a className="primary-button" href={`/api/v1/auth/oidc/start/?next=${encodeURIComponent(errorCode ? '/' : window.location.pathname + window.location.search + window.location.hash)}`}>Đăng nhập bằng tài khoản công ty</a>
        <small>Chưa có tài khoản hoặc quên mật khẩu? Liên hệ HR hoặc Leader của bạn.</small>
      </section> : <form className="login-card" onSubmit={submit}>
        <h2>Đăng nhập</h2>
        <p>Dùng mã nhân sự và mật khẩu công ty.</p>
        <label>Tài khoản<input name="username" placeholder="Mã nhân sự, ví dụ MRE001" value={username} onChange={(event) => setUsername(event.target.value)} autoComplete="username" autoCapitalize="none" spellCheck={false} required /></label>
        <label htmlFor="login-password">Mật khẩu</label>
        <div className="login-password-field">
          <input id="login-password" ref={passwordInput} name="password" type={showPassword ? 'text' : 'password'} value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" autoCapitalize="none" spellCheck={false} required />
          <button type="button" className="login-password-toggle" aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'} aria-controls="login-password" onClick={() => {
            setPassword(passwordInput.current?.value ?? password)
            setShowPassword(current => !current)
          }}>{showPassword ? 'Ẩn' : 'Hiện'}</button>
        </div>
        {error && <div className="alert alert--error" role="alert">{error}</div>}
        <button className="primary-button" disabled={loading}>{loading ? 'Đang xác thực…' : 'Đăng nhập MRERP'}</button>
        <small>{session?.auth_method === 'native' ? 'Quên mật khẩu? Liên hệ hành chính nhân sự.' : 'Mock login tự động bị khóa khi cấu hình production.'}</small>
      </form>}
    </section>
  </main>
}
