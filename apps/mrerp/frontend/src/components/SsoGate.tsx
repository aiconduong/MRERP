import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../api'
import { AppIcon } from './AppIcon'
import { Button, control } from '../ui/kit'

export type SsoRequest = { client: string; redirect_uri: string; state: string; challenge: string }

const NAMES: Record<string, string> = { kanban: 'Trello', assets: 'Tài sản' }

/** Trello and Tài sản send people here to sign in with ERP (ADR 20261226). The server checks every value again. */
export function readSsoRequest(search = window.location.search): SsoRequest | null {
  const q = new URLSearchParams(search)
  const client = q.get('sso')
  if (!client) return null
  return { client, redirect_uri: q.get('redirect_uri') ?? '', state: q.get('state') ?? '', challenge: q.get('challenge') ?? '' }
}

export function SsoGate({ request }: { request: SsoRequest }) {
  const [step, setStep] = useState<'busy' | 'password' | 'refused'>('busy')
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)
  const started = useRef(false)
  const name = NAMES[request.client] ?? 'sản phẩm'
  const go = useCallback(async (password?: string) => {
    setError('')
    try {
      // replace: Back must not return to a page that would sign in again.
      window.location.replace((await api.ssoAuthorize(request, password)).redirect)
    } catch (reason) {
      const code = (reason as { code?: string }).code
      if (code === 'sso_password_required') { setStep('password'); return }
      setError(reason instanceof Error ? reason.message : 'Chưa mở được. Vui lòng thử lại.')
      if (!password) setStep('refused')
    }
  }, [request])
  useEffect(() => { if (!started.current) { started.current = true; void go() } }, [go])

  if (step === 'busy') return <div className="boot-screen"><img className="boot-brand-logo" src="/brand/mr-ecom-logo.png" alt="MR ECOM" /><p>Đang mở {name}…</p></div>
  return <main className="tw grid min-h-dvh place-items-center bg-canvas px-4 py-10"><form className="grid w-full max-w-[420px] animate-pop-in gap-4 rounded-2xl border border-line bg-surface p-7 shadow-pop max-sm:p-5" onSubmit={async event => {
    event.preventDefault()
    const password = String(new FormData(event.currentTarget).get('password') || '')
    if (!password || sending) return
    setSending(true)
    await go(password)
    setSending(false)
  }}>
    <span className="grid size-11 place-items-center rounded-full bg-warning-transparent text-warning ring-8 ring-warning-transparent/50" aria-hidden="true"><AppIcon name="lock" size={20}/></span>
    <h1 className="text-xl font-semibold tracking-[-0.01em] text-ink">{step === 'password' ? `Nhập lại mật khẩu để vào ${name}` : `Chưa vào được ${name}`}</h1>
    {step === 'password' && <label className="grid gap-1.5 text-[13px] font-medium text-ink">Mật khẩu ERP<input className={control} name="password" type="password" autoComplete="current-password" required autoFocus /></label>}
    {error && <p role="alert" className="rounded-ctl border border-danger/20 bg-danger-transparent px-3.5 py-2.5 text-sm text-danger">{error}</p>}
    <div className="mt-1 grid gap-2">
      {step === 'password' && <Button type="submit" variant="primary" size="lg" busy={sending}>Tiếp tục</Button>}
      <Button variant="ghost" onClick={() => window.location.replace('/')}>Về MRERP</Button>
    </div>
  </form></main>
}
