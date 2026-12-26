import { useEffect, useState, type ReactNode } from 'react'
import { api } from '../api'
import type { Employee } from '../types'
import { AppIcon } from '../components/AppIcon'
import { Button, Notice, Skeleton, surface } from '../ui/kit'
import { cx } from '../ui/tw'
import { ProfileFields, formOf, missingOf, qrProblem, type ProfileForm } from './ProfileFields'

/** Once per person: the app stays shut until the profile is complete, the person has ticked it and HCNS has approved it. */
export function RequiredProfile({ onCheck, onLogout }: { onCheck: () => Promise<void>; onLogout: () => Promise<void> }) {
  const [me, setMe] = useState<Employee | null>(null)
  const [form, setForm] = useState<ProfileForm | null>(null)
  const [ticked, setTicked] = useState(false)
  const [marks, setMarks] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [waiting, setWaiting] = useState(false)
  // Someone who ticked before every field was required still has to fill the rest and send it.
  const take = (e: Employee) => { const sent = !!e.profile_confirmed_at && !missingOf(formOf(e), e.bank_qr_url).length; setMe(e); setForm(formOf(e)); setTicked(sent); setWaiting(sent) }
  const say = (reason: unknown) => setError(reason instanceof Error ? reason.message : 'Chưa lưu được.')
  useEffect(() => { api.me().then(take).catch(say) }, [])
  // While waiting, ask now and then: approved opens the app, returned brings the form back.
  useEffect(() => {
    if (!waiting) return
    const ask = () => { if (document.hidden) return; void onCheck().catch(() => undefined); api.me().then(e => { if (!e.profile_confirmed_at) take(e) }).catch(() => undefined) }
    const timer = window.setInterval(ask, 20000)
    document.addEventListener('visibilitychange', ask)
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', ask) }
  }, [waiting, onCheck])
  const run = async (work: () => Promise<void>) => { setBusy(true); setError(''); try { await work() } catch (reason) { say(reason) } finally { setBusy(false) } }
  const missing = me && form ? missingOf(form, me.bank_qr_url) : []
  const qr = (file?: File) => { if (!file) return; const problem = qrProblem(file); if (problem) { setError(problem); return } void run(async () => setMe(await api.uploadBankQr(file))) }
  const send = () => {
    if (!me?.version || !form) return
    if (missing.length || !ticked) { setMarks(true); setError(missing.length ? `Còn thiếu ${missing.length} mục.` : 'Bạn chưa tích ô xác nhận.'); window.scrollTo({ top: 0, behavior: 'smooth' }); return }
    void run(async () => { take(await api.confirmMe({ ...form, expected_version: me.version! })); window.scrollTo({ top: 0 }); await onCheck() })
  }
  const step = (done: boolean, title: string, note: ReactNode) => <div className="flex items-start gap-3">
    <span aria-hidden="true" className={cx('mt-0.5 grid size-5 shrink-0 place-items-center rounded-[5px]', done ? 'bg-primary text-white' : 'border border-line-2 bg-surface-2')}>{done && <AppIcon name="check" size={13}/>}</span>
    <span className="grid gap-0.5"><strong className="text-sm font-semibold text-ink">{title}</strong><small className="text-[13px] text-ink-2">{note}</small></span>
  </div>
  return <main className="tw min-h-dvh bg-canvas px-4 py-8 max-sm:px-3 max-sm:py-4"><div className="mx-auto grid w-full max-w-[720px] gap-4">
    <header className="flex items-center gap-3 px-1"><img src="/brand/mr-ecom-logo.png" alt="" className="size-10 rounded-full"/><h1 className="min-w-0 flex-1 text-xl font-semibold tracking-[-0.01em] text-ink">{waiting ? 'Chờ HCNS duyệt hồ sơ' : 'Hoàn tất hồ sơ để dùng app'}</h1><Button variant="ghost" size="sm" disabled={busy} onClick={() => { void onLogout() }}>Đăng xuất</Button></header>
    {error && <Notice tone="danger">{error}</Notice>}
    {me?.profile_return_note && !waiting && <Notice tone="warning">HCNS trả lại: {me.profile_return_note}</Notice>}
    {waiting && <section aria-label="Tình trạng duyệt" className={cx(surface, 'grid gap-4 p-5')}>
      {step(true, 'Tôi đã kiểm tra và xác nhận đúng', 'Đã gửi')}
      {step(false, 'HCNS duyệt', me?.profile_approvers?.length ? `Đang chờ ${me.profile_approvers.join(' hoặc ')}` : 'Đang chờ')}
      <div className="flex flex-wrap gap-2 border-t border-line pt-4"><Button variant="primary" busy={busy} onClick={() => void run(onCheck)}>Kiểm tra lại</Button><Button disabled={busy} onClick={() => setWaiting(false)}>Sửa hồ sơ</Button></div>
    </section>}
    {!me || !form ? !error && <div role="status" aria-busy="true" className={cx(surface, 'grid gap-3 p-5')}><Skeleton className="h-9 w-full"/><Skeleton className="h-9 w-full"/><Skeleton className="h-9 w-2/3"/></div>
      : <section aria-label="Thông tin của tôi" className={cx(surface, 'grid gap-4 p-5 max-sm:p-4 sm:grid-cols-2')}>
        <ProfileFields employee={me} form={form} onForm={setForm} onQr={qr} onDropQr={() => void run(async () => setMe(await api.removeBankQr()))} missing={marks && !waiting ? missing : []} locked={waiting}/>
      </section>}
    {me && !waiting && <section aria-label="Xác nhận hồ sơ" className="sticky bottom-3 flex flex-wrap items-center gap-x-4 gap-y-3 rounded-card border border-primary/30 bg-surface p-4 shadow-pop">
      <div className="grid min-w-56 flex-1 gap-2.5">
        <label className="flex cursor-pointer items-center gap-2.5 text-sm font-medium text-ink"><input type="checkbox" className="size-[18px] cursor-pointer accent-(--color-primary)" checked={ticked} onChange={e => setTicked(e.target.checked)}/>Tôi đã kiểm tra và xác nhận đúng</label>
        <label className="flex items-center gap-2.5 text-sm font-medium text-ink-3"><input type="checkbox" className="size-[18px]" disabled checked={false} readOnly/>HCNS duyệt</label>
      </div>
      <div className="flex items-center gap-3 max-sm:w-full">{missing.length > 0 && <span className="text-[13px] text-ink-3 tabular-nums">Còn {missing.length} mục</span>}<Button variant="primary" size="lg" className="max-sm:flex-1" busy={busy} onClick={send}>Gửi HCNS duyệt</Button></div>
    </section>}
  </div></main>
}
