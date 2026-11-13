import { useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { api } from '../api'
import type { Session } from '../types'
import './login-password.css'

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

  return <main className="login-shell">
    <section className="login-story">
      <img className="login-brand-logo" src="/brand/mr-ecom-logo.png" alt="MR ECOM" />
      <p className="eyebrow">MRERP WORKSPACE</p>
      <h1>Một nơi để đội ngũ<br />làm việc rõ ràng hơn.</h1>
      <p className="lead">{(oidc || session?.auth_method === 'native') ? 'Theo dõi công việc, gửi đơn nghỉ và xem thông tin nhân sự trong không gian làm việc của công ty.' : 'Tổng quan, Bảng tin, Nhân sự và Công việc được nối xuyên giao diện, API, dữ liệu, quyền và audit. Mock Identity chỉ hoạt động trong môi trường phát triển.'}</p>
      <div className="trust-row">{oidc ? <><span>Tài khoản công ty</span><span>Thông tin đúng quyền</span><span>Hỗ trợ từ HR</span></> : <><span>Session cookie</span><span>Server authorization</span><span>Audit trail</span></>}</div>
    </section>
    <section className="login-card-wrap">
      {oidc ? <section className="login-card" aria-label="Đăng nhập tài khoản công ty">
        <div className="login-card__top"><span className="live-dot" /> MRERP · PILOT LOCAL</div>
        <h2>Chào mừng trở lại</h2>
        <p>Sử dụng tài khoản do công ty cấp để vào không gian làm việc.</p>
        {oidcError && <div className="alert alert--error" role="alert">{oidcError}</div>}
        <a className="primary-button" href={`/api/v1/auth/oidc/start/?next=${encodeURIComponent(errorCode ? '/' : window.location.pathname + window.location.search + window.location.hash)}`}>Đăng nhập bằng tài khoản công ty</a>
        <small>Chưa có tài khoản hoặc quên mật khẩu? Liên hệ HR hoặc Leader của bạn.</small>
      </section> : <form className="login-card" onSubmit={submit}>
        <div className="login-card__top"><span className="live-dot" /> {session?.auth_method === 'native' ? 'MRERP' : 'DEVELOPMENT IDENTITY'}</div>
        <h2>Chào mừng trở lại</h2>
        <p>Đăng nhập bằng mã nhân sự và mật khẩu đã được cấp.</p>
        <label>Tài khoản<input name="username" placeholder="Nhập mã nhân sự" value={username} onChange={(event) => setUsername(event.target.value)} autoComplete="username" autoCapitalize="none" spellCheck={false} required /></label>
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
