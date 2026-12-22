// ADR-0154: "Chấm công" — copy of work.mrecom.vn pages/AttendanceClock.jsx. Phone only; the server writes the time.
// Layers chosen by HR (Thiết lập): office wifi; registered phone + Face ID / fingerprint (passkey); live selfie.
import { useCallback, useEffect, useRef, useState } from 'react'
import { AppIcon } from '../components/AppIcon'
import { Button, toast } from '../ui/kit'
import { cx } from '../ui/tw'
import { errorText } from '../taskboard/api'
import { INP, useConfirm } from '../taskboard/shared'
import { type ClockEvent, type ClockStatus, HALF, clockApi, createPasskey, deviceId, getPasskey, hasScreenLock, inAppBrowser, isIos, isMobile, methodText, phoneModel, softFingerprint, waErr } from './api'
import { CARD, ClockMonth } from './ClockMonth'
import { FixDay } from './ClockFix'

const EV_STATUS: Record<string, [string, string]> = {
  ok: ['Đã ghi nhận', 'bg-emerald-50 text-emerald-700'], review: ['Chờ HR duyệt', 'bg-amber-50 text-amber-700'],
  approved: ['Đã duyệt', 'bg-sky-50 text-sky-700'], rejected: ['Bị từ chối', 'bg-red-50 text-red-700'],
}

export function ClockMine({ onLeave }: { onLeave?: (kind: 'leave' | 'late') => void }) {
  const [tab, setTab] = useState<'today' | 'month'>('today')
  return (
    <div className="tw mx-auto max-w-md space-y-3 px-3 py-4 sm:px-4">
      <div role="tablist" className="grid grid-cols-2 rounded-xl bg-surface-2 p-1">
        {([['today', 'Hôm nay'], ['month', 'Lịch sử']] as const).map(([k, l]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
            className={cx('cursor-pointer rounded-lg! border-0 py-2 text-center text-sm font-medium', tab === k ? 'bg-surface text-ink shadow-[0_1px_2px_rgb(15_23_42/0.08)]' : 'bg-transparent text-ink-3')}>{l}</button>
        ))}
      </div>
      {tab === 'today' ? <ClockToday onLate={onLeave && (() => onLeave('late'))} /> : <ClockMonth onLeave={onLeave && (() => onLeave('leave'))} dayExtra={(d, reload) => <FixDay key={d.date} d={d} reload={reload} />} />}
    </div>
  )
}

// 22/12/2026 (user): "Xin đến muộn" is offered only in the morning rush, Vietnam time; the form itself opens at any hour from Nghỉ phép.
const LATE_FROM = '07:30', LATE_UNTIL = '09:00'

function ClockToday({ onLate }: { onLate?: () => void }) {
  const [st, setSt] = useState<ClockStatus | null>(null)
  const [err, setErr] = useState('')
  const [step, setStep] = useState<'idle' | 'camera' | 'sending'>('idle')
  const [purpose, setPurpose] = useState<'in' | 'out' | 'register'>('in')
  const [agree, setAgree] = useState(false)
  const [reason, setReason] = useState('')
  const [result, setResult] = useState<ClockEvent | null>(null)
  const [busy, setBusy] = useState(false)
  const [clock, setClock] = useState(() => new Date().toLocaleTimeString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit' }))
  useEffect(() => { const t = setInterval(() => setClock(new Date().toLocaleTimeString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit' })), 10000); return () => clearInterval(t) }, [])
  const [confirm, confirmUi] = useConfirm()
  const videoRef = useRef<HTMLVideoElement | null>(null), streamRef = useRef<MediaStream | null>(null)
  const challengeRef = useRef<{ nonce: string; webauthn: any; at: number } | null>(null)
  const regOptsRef = useRef<{ o: any; at: number } | null>(null)
  const modelRef = useRef<string | undefined>(undefined)
  useEffect(() => { phoneModel().then(m => { modelRef.current = m }) }, [])
  // "Đổi": the phone's own key proves the owner (rekey = new key on this phone; recover = the browser forgot the phone)
  const [change, setChange] = useState<null | 'menu' | 'move'>(null)
  const [keyHelp, setKeyHelp] = useState('')
  const [noLock, setNoLock] = useState(false) // the browser says it cannot use the phone's lock; it can be wrong, so "Tạo khoá" stays
  const [keyFailed, setKeyFailed] = useState(false)
  const rekeyRef = useRef<{ nonce: string; webauthn: any; at: number } | null>(null)

  const load = useCallback(() => clockApi.status(deviceId()).then(setSt).catch(e => setErr(errorText(e, 'Không tải được'))), [])
  useEffect(() => { load() }, [load])
  const stopCam = () => { streamRef.current?.getTracks().forEach(t => t.stop()); streamRef.current = null }
  useEffect(() => () => stopCam(), [])
  const supported = typeof window !== 'undefined' && !!window.PublicKeyCredential

  const openCamera = async () => {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 640 } }, audio: false })
    streamRef.current = stream; setStep('camera')
    setTimeout(() => { if (videoRef.current) { videoRef.current.srcObject = stream; videoRef.current.play().catch(() => {}) } }, 50)
  }
  const camError = (e: any) => { stopCam(); setStep('idle'); toast(e?.name === 'NotAllowedError' ? 'Bạn cần cho phép dùng camera' : errorText(e, 'Không mở được camera'), 'danger') }

  const quickPunch = async (t: 'in' | 'out') => {
    setResult(null); setBusy(true)
    try { const r = await clockApi.punch({ type: t, device_id: deviceId(), fp: softFingerprint(), model: modelRef.current }); setResult(r.event); toast(t === 'in' ? 'Đã chấm vào' : 'Đã chấm ra'); load() }
    catch (e) { toast(errorText(e, 'Chưa chấm công được'), 'danger') }
    setBusy(false)
  }
  const beginPunch = async (t: 'in' | 'out') => {
    setResult(null); setPurpose(t)
    try { challengeRef.current = { ...(await clockApi.challenge()), at: Date.now() }; await openCamera() } catch (e) { camError(e) }
  }
  // Fingerprint mode: fetch the challenge ahead so the tap calls Face ID / fingerprint at once (iOS needs the tap)
  const prefetch = useCallback(() => clockApi.challenge().then(c => { challengeRef.current = { ...c, at: Date.now() } }).catch(() => { challengeRef.current = null }), [])
  const fingerReady = !!st && !st.quick && st.selfie === false && st.device.status === 'approved' && st.device.has_passkey
  useEffect(() => {
    if (!fingerReady) return
    prefetch(); const t = setInterval(prefetch, 90000)
    return () => clearInterval(t)
  }, [fingerReady, prefetch])
  const fingerPunch = async (t: 'in' | 'out') => {
    setResult(null)
    const ch = challengeRef.current
    if (!ch || Date.now() - ch.at > 100000) { await prefetch(); toast('Bấm lại một lần nữa', 'info'); return }
    let assertion
    try { assertion = await getPasskey(ch.webauthn) } catch (e) { prefetch(); if (await hasScreenLock()) toast(waErr(e), 'danger'); else setNoLock(true); return }
    setBusy(true)
    try {
      const r = await clockApi.punch({ type: t, nonce: ch.nonce, device_id: deviceId(), fp: softFingerprint(), assertion, model: modelRef.current })
      setResult(r.event); toast(t === 'in' ? 'Đã chấm vào' : 'Đã chấm ra'); load()
    } catch (e) { toast(errorText(e, 'Không chấm công được'), 'danger') }
    challengeRef.current = null; prefetch(); setBusy(false)
  }
  const registered = (s: string) => toast(s === 'approved' ? 'Đã đăng ký máy' : 'Đã gửi, chờ HR duyệt')
  const beginRegister = async () => {
    if (!st) return
    setResult(null); setPurpose('register')
    if (st.device.employee_has_approved && reason.trim().length < 5) { toast('Nhập lý do đổi thiết bị (ít nhất 5 ký tự)', 'danger'); return }
    if (!st.selfie) {
      setBusy(true)
      try { const r = await clockApi.register({ device_id: deviceId(), fp: softFingerprint(), reason: reason.trim(), model: modelRef.current }); registered(r.status); setReason(''); load() }
      catch (e) { toast(errorText(e, 'Không đăng ký được'), 'danger') }
      setBusy(false); return
    }
    try { await openCamera() } catch (e) { camError(e) }
  }
  const capture = () => {
    const v = videoRef.current
    if (!v || !v.videoWidth) { toast('Camera chưa sẵn sàng', 'danger'); return null }
    const w = Math.min(480, v.videoWidth), h = Math.round(v.videoHeight * (w / v.videoWidth))
    const c = document.createElement('canvas'); c.width = w; c.height = h
    c.getContext('2d')!.drawImage(v, 0, 0, w, h)
    return c.toDataURL('image/jpeg', 0.72)
  }
  const shoot = async () => {
    const photo = capture(); if (!photo) return
    stopCam()
    if (purpose === 'register') {
      setStep('sending')
      try { const r = await clockApi.register({ device_id: deviceId(), fp: softFingerprint(), photo, reason: reason.trim(), model: modelRef.current }); registered(r.status); setReason(''); load() }
      catch (e) { toast(errorText(e, 'Không đăng ký được'), 'danger') }
      setStep('idle'); return
    }
    let assertion
    try { assertion = await getPasskey(challengeRef.current!.webauthn) } catch (e) { setStep('idle'); toast(waErr(e), 'danger'); return }
    setStep('sending')
    try {
      const r = await clockApi.punch({ type: purpose, nonce: challengeRef.current!.nonce, photo, device_id: deviceId(), fp: softFingerprint(), assertion, captured_at: Date.now(), model: modelRef.current })
      setResult(r.event); toast(purpose === 'in' ? 'Đã chấm vào' : 'Đã chấm ra'); load()
    } catch (e) { toast(errorText(e, 'Không chấm công được'), 'danger') }
    setStep('idle')
  }

  // iPhone Safari opens Face ID only inside the tap: fetch the key options before the user taps
  const needKey = !!st && !st.quick && ['approved', 'pending'].includes(st.device.status) && !st.device.has_passkey
  const prefetchReg = useCallback(() => clockApi.passkeyOptions(deviceId()).then(o => { regOptsRef.current = { o, at: Date.now() } }).catch(() => { regOptsRef.current = null }), [])
  useEffect(() => {
    if (!needKey) return
    prefetchReg(); const t = setInterval(prefetchReg, 90000)
    return () => clearInterval(t)
  }, [needKey, prefetchReg])
  // Told before the tap: without a screen lock the phone's own error says nothing useful.
  const checkLock = useCallback(async () => { const ok = await hasScreenLock(); setNoLock(!ok); return ok }, [])
  useEffect(() => { if (needKey && supported && isMobile()) checkLock() }, [needKey, supported, checkLock])
  const makePasskey = async () => {
    const pre = regOptsRef.current
    if (!pre || Date.now() - pre.at > 100000) { await prefetchReg(); toast('Bấm lại một lần nữa', 'info'); return }
    setBusy(true); setKeyHelp('')
    try {
      const response = await createPasskey(pre.o)
      regOptsRef.current = null
      await clockApi.passkeyVerify({ device_id: deviceId(), response, model: modelRef.current })
      toast('Đã tạo khoá'); load()
    } catch (e) { if (e instanceof DOMException && e.name === 'NotSupportedError') setKeyHelp(waErr(e)); else { checkLock(); toast(e instanceof DOMException ? waErr(e) : errorText(e, 'Không tạo được khoá'), 'danger') } prefetchReg() }
    setBusy(false)
  }
  const prefetchRekey = useCallback(() => clockApi.challenge(true).then(c => { rekeyRef.current = { ...c, at: Date.now() } }).catch(() => { rekeyRef.current = null }), [])
  const lost = st?.device.status === 'lost'
  // Same phone, but this browser lost its id (home-screen icon, private tab, cleared data): the key proves it.
  const canProve = lost || !!st?.device.can_recover
  useEffect(() => {
    if (!change && !canProve) return
    prefetchRekey(); const t = setInterval(prefetchRekey, 90000)
    return () => clearInterval(t)
  }, [change, canProve, prefetchRekey])
  const proveAnd = async (action: 'rekey' | 'recover') => {
    const ch = rekeyRef.current
    if (!ch?.webauthn || Date.now() - ch.at > 100000) { await prefetchRekey(); toast(rekeyRef.current?.webauthn ? 'Bấm lại một lần nữa' : 'Máy chưa có khoá để xác minh', 'info'); if (!rekeyRef.current?.webauthn) setKeyFailed(true); return }
    let assertion
    try { assertion = await getPasskey(ch.webauthn) } catch (e) { rekeyRef.current = null; prefetchRekey(); setKeyFailed(true); toast(waErr(e), 'danger'); return }
    setBusy(true)
    try {
      await clockApi.rekey({ action, nonce: ch.nonce, assertion, device_id: deviceId() })
      toast(action === 'rekey' ? 'Đã xoá khoá cũ. Bấm "Tạo khoá" để đăng ký lại' : 'Đã nhận lại máy')
      setChange(null); setKeyFailed(false); load()
    } catch (e) { setKeyFailed(true); toast(errorText(e, 'Không xác minh được'), 'danger') }
    rekeyRef.current = null; setBusy(false)
  }
  const copyLink = async () => {
    try { await navigator.clipboard.writeText(window.location.origin); toast('Đã sao chép link') } catch { toast(`Gõ ${window.location.host} vào ${isIos() ? 'Safari' : 'Chrome'}`, 'info') }
  }
  const askHr = async (why = 'Không xác minh được khoá trên điện thoại') => {
    setBusy(true)
    try { await clockApi.deviceHelp(why); toast('Đã báo HR') } catch (e) { toast(errorText(e, 'Chưa gửi được'), 'danger') }
    setBusy(false)
  }
  const accept = async () => { try { await clockApi.consent(); load() } catch (e) { toast(errorText(e, 'Không lưu được'), 'danger') } }
  const setupWifi = async () => {
    if (!await confirm('Wifi điện thoại đang kết nối là wifi văn phòng? Sau khi lưu, nhân sự văn phòng phải dùng wifi này mới chấm công được.', { confirmLabel: 'Lưu wifi' })) return
    try { const r = await clockApi.wifiAddCurrent(); toast(`Đã lưu wifi văn phòng (${r.ip})`); load() } catch (e) { toast(errorText(e, 'Không lưu được'), 'danger') }
  }

  if (err) return <p className="p-6 text-sm text-danger">{err}</p>
  if (!st) return <p className="py-10 text-center text-sm text-ink-3">Đang tải…</p>
  const mobile = isMobile()
  const dv = st.device
  const wifiOnly = !!st.exception // no key: only the phone registered to this person counts (ADR-0178)
  const quick = st.quick && !wifiOnly
  const selfie = !quick && !wifiOnly && st.selfie !== false
  const ready = quick || (dv.status === 'approved' && (dv.has_passkey || wifiOnly))
  // Zalo, Messenger...: the phone's lock is out of reach there, whatever the phone has.
  const inApp = mobile && !quick && !wifiOnly && !ready && inAppBrowser()
  const canUse = quick || wifiOnly || supported
  const flagTxt = (f: string) => st.flag_text[f] || f
  const punchWith = (t: 'in' | 'out') => (quick || wifiOnly ? quickPunch(t) : selfie ? beginPunch(t) : fingerPunch(t))
  const act: 'in' | 'out' = st.checked_in ? 'out' : 'in'
  const wifiBad = st.wifi.required && (!st.wifi.configured || !st.wifi.ok)
  const hiddenIp = mobile && wifiBad && !!st.wifi.hidden
  const canPunch = mobile && canUse && ready && st.wifi.ok && !busy
  const live = st.events.filter(e => e.status !== 'rejected')
  const firstIn = live.find(e => e.type === 'in')?.local_time.slice(0, 5) ?? null
  const lastOut = [...live].reverse().find(e => e.type === 'out')?.local_time.slice(0, 5) ?? null
  const devText = dv.status === 'approved' ? 'Cần tạo khoá cho máy này'
    : dv.status === 'pending' ? 'Đang chờ HR duyệt máy mới' : dv.status === 'blocked' ? 'Máy này bị từ chối'
    : dv.status === 'replaced' ? 'Máy này đã được thay bằng máy khác' : dv.status === 'conflict' ? (dv.owner ? `Máy này đang gắn với ${dv.owner.code} · ${dv.owner.name}` : 'Máy này đang gắn với người khác')
    : dv.status === 'lost' ? 'Trình duyệt không còn nhận ra máy này' : 'Máy này chưa đăng ký'
  const [d, m] = st.today.split('-').reverse()
  const dow = ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'][new Date(`${st.today}T00:00:00Z`).getUTCDay()]
  const why = !mobile ? 'Chấm trên điện thoại' : inApp ? '' : !canUse ? 'Trình duyệt chưa hỗ trợ khoá' : !ready ? '' : wifiBad && !hiddenIp ? 'Nối wifi công ty' : ''

  return (
    <div className="space-y-3">
      {confirmUi}
      {!st.consent.given && selfie ? (
        <section className={cx(CARD, 'space-y-3 p-4')}>
          <h3 className="m-0 text-[15px] font-semibold text-ink">Thu thập ảnh chấm công</h3>
          <p className="m-0 text-sm text-ink-2">{st.consent.text}</p>
          <label className="flex cursor-pointer items-start gap-2 text-sm text-ink"><input type="checkbox" className="mt-0.5 size-4 accent-[var(--color-primary)]" checked={agree} onChange={e => setAgree(e.target.checked)} /> Tôi đồng ý</label>
          <Button variant="primary" className="w-full" disabled={!agree} onClick={accept}>Tiếp tục</Button>
        </section>
      ) : step !== 'idle' ? (
        <section className={cx(CARD, 'space-y-3 p-4')}>
          <h3 className="m-0 text-center text-[15px] font-semibold text-ink">{purpose === 'register' ? 'Chụp ảnh đăng ký máy' : purpose === 'in' ? 'Chấm vào' : 'Chấm ra'}</h3>
          <div className="aspect-square overflow-hidden rounded-2xl bg-black"><video ref={videoRef} playsInline muted autoPlay className="size-full -scale-x-100 object-cover" /></div>
          <Button variant="primary" className="h-12 w-full" busy={step === 'sending'} onClick={shoot}>Chụp</Button>
          <Button className="w-full" disabled={step === 'sending'} onClick={() => { stopCam(); setStep('idle') }}>Huỷ</Button>
        </section>
      ) : (
        <>
          <section className={cx(CARD, 'px-4 pt-5 pb-4 text-center')}>
            <div className="text-sm text-ink-3">{dow}, {d}/{m} · {st.employee.remote_half ? `Remote${HALF[st.employee.remote_half]}` : st.employee.work_mode === 'remote' ? 'Remote' : 'Văn phòng'}</div>
            {st.wifi.required && (
              <button type="button" onClick={load} title="Kiểm tra lại"
                className={cx('mt-2 inline-flex cursor-pointer items-center gap-1.5 rounded-full! border-0 px-3 py-1 text-xs font-medium', hiddenIp ? 'bg-amber-50 text-amber-800' : wifiBad ? 'bg-red-50 text-red-700' : 'bg-emerald-50 text-emerald-700')}>
                <span className={cx('size-1.5 rounded-full', hiddenIp ? 'bg-amber-500' : wifiBad ? 'bg-red-500' : 'bg-emerald-500')} />
                {!st.wifi.configured ? 'Chưa đặt wifi văn phòng' : st.wifi.ok ? 'Wifi công ty' : hiddenIp ? 'Máy đang ẩn địa chỉ mạng' : 'Không phải wifi công ty'}

              </button>
            )}
            {st.exception && <div className="mt-2 text-xs text-sky-700">Chấm bằng wifi{st.exception.until ? ` đến ${st.exception.until.split('-').reverse().slice(0, 2).join('/')}` : ''}</div>}

            <button type="button" disabled={!canPunch} onClick={() => punchWith(act)}
              className={cx('mx-auto mt-5 grid size-40 cursor-pointer place-items-center rounded-full! border-0 transition-transform active:scale-95 disabled:cursor-default disabled:active:scale-100',
                canPunch ? (act === 'in' ? 'bg-primary text-white shadow-[0_10px_24px_-8px_var(--color-primary)]' : 'bg-amber-500 text-white shadow-[0_10px_24px_-8px_rgb(245_158_11)]') : 'bg-surface-2 text-ink-3')}>
              <span>
                <span className="block text-lg font-semibold">{busy ? 'Đang gửi…' : act === 'in' ? 'Chấm vào' : 'Chấm ra'}</span>
                <span className={cx('mt-0.5 block text-2xl font-bold tabular-nums', canPunch ? 'text-white/90' : 'text-ink-3')}>{clock}</span>
              </span>
            </button>
            {why && <div className="mt-2 text-xs text-ink-3">{why}</div>}
            {onLate && !firstIn && clock >= LATE_FROM && clock < LATE_UNTIL && <Button className="mt-4 h-11 w-full" onClick={onLate}>Xin đến muộn</Button>}

            <div className="mt-5 grid grid-cols-2 divide-x divide-line border-t border-line pt-3">
              {([['Vào', firstIn], ['Ra', lastOut]] as const).map(([l, v]) => (
                <div key={l}><div className="text-xs text-ink-3">{l}</div><div className={cx('text-lg font-semibold tabular-nums', v ? 'text-ink' : 'text-ink-3')}>{v ?? '--:--'}</div></div>
              ))}
            </div>
          </section>

          {hiddenIp && !inApp && (
            <section role="alert" className={cx(CARD, 'grid gap-3 p-4')}>
              <h3 className="m-0 text-[15px] font-semibold text-ink">{isIos() ? 'Tắt Chuyển tiếp bảo mật để chấm công' : 'Tắt VPN để chấm công'}</h3>
              <p className="m-0 text-sm text-ink-2">Máy đang ẩn địa chỉ mạng nên không nhận ra wifi công ty.</p>
              <ol className="m-0 grid list-decimal gap-1.5 pl-5 text-sm text-ink">{(isIos()
                ? ['Mở Cài đặt, bấm tên bạn ở trên cùng', 'iCloud → Chuyển tiếp bảo mật (Private Relay) → Tắt', 'Có 1.1.1.1 hoặc VPN thì tắt luôn']
                : ['Tắt app 1.1.1.1 hoặc VPN đang bật', 'Nối wifi công ty']).map(s => <li key={s}>{s}</li>)}</ol>
              <Button variant="primary" className="h-11 w-full" onClick={load}>Kiểm tra lại</Button>
            </section>
          )}

          {inApp && (
            <section role="alert" className={cx(CARD, 'space-y-3 p-4')}>
              <h3 className="m-0 text-[15px] font-semibold text-ink">Mở bằng {isIos() ? 'Safari' : 'Chrome'} để chấm công</h3>
              <p className="m-0 text-sm text-ink-2">Trang đang mở trong app khác (như Zalo, Messenger) nên không dùng được {isIos() ? 'Face ID' : 'khoá'} của máy.</p>
              <ol className="m-0 list-decimal space-y-1 pl-5 text-sm text-ink"><li>Bấm Sao chép link</li><li>Mở {isIos() ? 'Safari' : 'Chrome'}, dán link rồi đăng nhập</li><li>Vào Chấm công</li></ol>
              <Button variant="primary" className="w-full" onClick={copyLink}>Sao chép link</Button>
            </section>
          )}

          {!quick && !wifiOnly && !inApp && needKey && noLock && supported && mobile && (
            <section role="alert" className={cx(CARD, 'space-y-3 p-4')}>
              <h3 className="m-0 text-[15px] font-semibold text-ink">Trình duyệt báo chưa dùng được khoá của máy</h3>
              <p className="m-0 text-sm text-ink-2">Máy đã có {isIos() ? 'Face ID, Touch ID hoặc mật mã' : 'vân tay, mã hình hoặc PIN'} thì cứ bấm <b>Tạo khoá</b> bên dưới. Chưa có thì cài trước:</p>
              <p className="m-0 text-sm text-ink">{isIos() ? 'Cài đặt → Face ID / Touch ID & Mật mã → Bật mật mã' : 'Cài đặt → Bảo mật → Khoá màn hình → Mã hình hoặc PIN'}</p>
              <Button className="w-full" disabled={busy} onClick={() => askHr('Máy không dùng được khoá màn hình, xin chấm bằng wifi')}>Không được, nhờ HR</Button>
            </section>
          )}

          {!quick && !wifiOnly && !inApp && mobile && (!supported || keyHelp) && (
            <section className={cx(CARD, 'space-y-3 p-4')}>
              <p className="m-0 text-sm text-ink">Máy này không tạo được khoá để chấm bằng mã hình / PIN.</p>
              <Button className="w-full" disabled={busy} onClick={() => askHr('Máy quá cũ, không tạo được khoá, xin chấm bằng wifi')}>Nhờ HR cho chấm bằng wifi</Button>
            </section>
          )}

          {!quick && ready && (
            <section className={cx(CARD, 'p-4')}>
              <div className="flex items-center gap-3">
                <span className="grid size-9 shrink-0 place-items-center rounded-full bg-primary/10 text-primary"><AppIcon name="shield" size={16} /></span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium text-ink">{dv.label || 'Điện thoại này'}</div>
                  <div className="text-xs text-ink-3">{wifiOnly ? 'Chỉ máy và trình duyệt này' : methodText(dv.method)}</div>
                </div>
                {mobile && !change && !wifiOnly && <Button size="sm" onClick={() => { setKeyFailed(false); setChange('menu') }}>Đổi</Button>}
              </div>
              {change === 'menu' && (
                <div className="mt-3 space-y-2 border-t border-line pt-3">
                  <Button variant="primary" className="w-full" busy={busy} onClick={() => proveAnd('rekey')}>Tạo lại khoá trên máy này</Button>
                  <Button className="w-full" disabled={busy} onClick={() => setChange('move')}>Chuyển sang máy khác</Button>
                  {keyFailed && <Button className="w-full" disabled={busy} onClick={() => askHr()}>Nhờ HR đặt lại</Button>}
                  <Button variant="ghost" className="w-full" disabled={busy} onClick={() => { setChange(null); setKeyFailed(false) }}>Huỷ</Button>
                </div>
              )}
              {change === 'move' && (
                <div className="mt-3 space-y-2 border-t border-line pt-3">
                  <p className="m-0 text-sm text-ink-2">Trên máy mới: mở mrecom.vn → Chấm công → <b>Đổi sang máy này</b>. HR duyệt xong máy mới dùng được.</p>
                  <Button variant="ghost" className="w-full" onClick={() => setChange(null)}>Đóng</Button>
                </div>
              )}
            </section>
          )}

          {!quick && !ready && !inApp && (
            <section className={cx(CARD, 'space-y-3 p-4')}>
              <div className="flex items-center gap-2 text-sm text-ink"><AppIcon name="shield" size={16} /> {devText}</div>
              {dv.label && dv.status !== 'none' && <div className="-mt-2 pl-6 text-xs text-ink-3">{dv.label} · {methodText(dv.method)}</div>}
              {dv.status === 'none' && dv.current_label && <div className="-mt-2 pl-6 text-xs text-ink-3">Máy đang dùng: {dv.current_label}</div>}
              {canProve && !lost && mobile && supported && !wifiOnly && <p className="mt-0 mb-3 text-sm text-ink-2">Vẫn là điện thoại đã đăng ký? Xác minh để dùng ngay, không cần chờ HR.</p>}
              {canProve && mobile && supported && !wifiOnly && <Button variant="primary" className="w-full" busy={busy} onClick={() => proveAnd('recover')}>Xác minh bằng {methodText(isIos() ? 'ios' : 'android')}</Button>}
              {(lost || dv.status === 'replaced') && (keyFailed || wifiOnly) && <Button className="w-full" disabled={busy} onClick={() => askHr()}>Nhờ HR đặt lại</Button>}
              {(dv.status === 'approved' || dv.status === 'pending') && !dv.has_passkey && mobile && supported && !wifiOnly && (
                <Button variant={canProve ? 'secondary' : 'primary'} className="w-full" busy={busy} onClick={makePasskey}>Tạo khoá</Button>
              )}
              {keyHelp && <p role="alert" className="m-0 text-sm text-danger">{keyHelp}</p>}
              {dv.status === 'none' && mobile && <>
                {canProve && <p className="mt-0 mb-3 border-t border-line pt-3 text-sm text-ink-2">Nếu đây là điện thoại khác, HR cần duyệt.</p>}
                {dv.employee_has_approved && <input value={reason} onChange={e => setReason(e.target.value)} placeholder="Lý do đổi máy" aria-label="Lý do đổi máy" className={INP} />}
                <Button variant={canProve ? 'secondary' : 'primary'} className="w-full" disabled={busy} onClick={beginRegister}>{dv.employee_has_approved ? 'Đổi sang máy này' : 'Đăng ký máy này'}</Button>
              </>}
            </section>
          )}
          {st.wifi.can_setup && wifiBad && <Button className="w-full" onClick={setupWifi}>Lưu wifi này làm wifi văn phòng</Button>}

          {result?.status === 'review' && (
            <p className="m-0 rounded-2xl bg-amber-50 px-4 py-3 text-sm text-amber-800">Chờ HR duyệt: {result.flags.filter(f => f !== 'remote' && f !== 'wifi_only').map(flagTxt).join(', ')}</p>
          )}

          {st.events.length > 0 && (
            <section className={cx(CARD, 'px-4 py-2')}>
              <ul className="m-0 list-none divide-y divide-line p-0">
                {st.events.map(e => (
                  <li key={e.id} className="flex flex-wrap items-baseline gap-x-3 py-2 text-sm">
                    <span className="w-6 text-ink-3">{e.type === 'in' ? 'Vào' : 'Ra'}</span>
                    <span className={cx('tabular-nums', e.status === 'rejected' ? 'text-ink-3 line-through' : 'text-ink')}>{e.local_time}</span>
                    {e.status !== 'ok' && <span className={cx('ml-auto text-xs', EV_STATUS[e.status]?.[1])}>{EV_STATUS[e.status]?.[0]}</span>}
                    {e.review_note && e.status === 'rejected' && <span className="basis-full pl-9 text-xs text-ink-3">{e.review_note}</span>}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </div>
  )
}
