// ADR-0154 "Chỉ cần wifi": HR / CEO let one person clock in with the office wifi alone, for a phone that cannot hold a key
// (no Face ID / fingerprint / screen lock, no Google Play Services, broken or lost). Reason and end date; kept in Nhật ký.
import { useState } from 'react'
import { Button, toast } from '../ui/kit'
import { errorText } from '../taskboard/api'
import { type ClockPerson, clockApi } from './api'

const vnDay = (plus = 0) => new Date(Date.now() + 7 * 3600000 + plus * 86400000).toISOString().slice(0, 10)
const field = 'h-10 w-full rounded-[8px]! border border-line-2! bg-surface px-3 text-sm text-ink outline-none! focus:border-primary! focus:shadow-ring'
/** Still in force today (the server ignores it after the end date). */
export const wifiOnlyLive = (p: ClockPerson) => p.wifi_only && (!p.wifi_only_until || p.wifi_only_until >= vnDay())

export function WifiOnlySheet({ person, onClose, onSaved }: { person: ClockPerson; onClose: () => void; onSaved: () => void }) {
  const live = wifiOnlyLive(person)
  const [reason, setReason] = useState(live ? person.wifi_only_reason ?? '' : '')
  const [until, setUntil] = useState((live && person.wifi_only_until) || vnDay(7))
  const [busy, setBusy] = useState(false)
  const save = async (on: boolean) => {
    setBusy(true)
    try { await clockApi.setWifiOnly(person.id, on ? { on, reason: reason.trim(), until } : { on }); toast(on ? 'Đã cho chấm bằng wifi' : 'Đã tắt'); onSaved() }
    catch (e) { toast(errorText(e, 'Không lưu được'), 'danger'); setBusy(false) }
  }
  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/50 p-4" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div role="dialog" aria-modal="true" aria-label={`Chấm bằng wifi: ${person.full_name}`} className="w-full max-w-sm space-y-3 rounded-xl bg-surface p-4 shadow-pop">
        <div><p className="m-0 font-semibold text-ink">Chấm bằng wifi</p><p className="m-0 text-xs text-ink-3">{person.full_name} · {person.employee_code}</p></div>
        <p className="mt-0 mb-3 text-sm text-ink-2">Dùng khi máy không có vân tay, Face ID và cũng không dùng được mã hình / PIN. Người này nối wifi công ty rồi chấm trên đúng một điện thoại đã đăng ký.</p>
        <label className="block space-y-1 text-sm text-ink"><span>Lý do</span><input autoFocus className={field} value={reason} maxLength={300} onChange={e => setReason(e.target.value)} placeholder="Ví dụ: Máy hỏng Face ID" /></label>
        <label className="block space-y-1 text-sm text-ink"><span>Đến hết ngày</span><input type="date" className={field} value={until} min={vnDay()} onChange={e => setUntil(e.target.value)} /></label>
        <div className="flex flex-wrap justify-end gap-2">
          {live && <Button className="mr-auto text-danger" disabled={busy} onClick={() => save(false)}>Tắt</Button>}
          <Button disabled={busy} onClick={onClose}>Huỷ</Button>
          <Button variant="primary" busy={busy} disabled={reason.trim().length < 5 || !until} onClick={() => save(true)}>Lưu</Button>
        </div>
      </div>
    </div>
  )
}
