// Giải trình quên chấm công (user 17/12/2026, theo Lark): staff who forgot to check in / out send a short text form to HCNS
// from "Lịch sử"; HCNS / CEO / admin decide in "Duyệt chấm công → Giải trình". Approved = the asked time is written into the
// day (month attendance, source "fix") and counts like a punch. Needs: GET/POST fix/, PUT fix/<id>/ under /api/v1/attendance-clock/.
import { useEffect, useState } from 'react'
import { request } from '../api'
import { toast, Button, Badge } from '../ui/kit'
import { cx } from '../ui/tw'
import { errorText } from '../taskboard/api'
import type { MonthDay } from './api'

const B = '/api/v1/attendance-clock/fix/'
export type FixKind = 'in' | 'out' | 'both'
export type Fix = {
  id: number; employee_id: string; full_name: string; employee_code: string; date: string; kind: FixKind
  time_in: string | null; time_out: string | null; reason: string; status: 'pending' | 'approved' | 'rejected'
  created_at: string; decided_by: string | null; decided_at: string | null; note: string | null
}
export const fixApi = {
  list: (status: 'pending' | 'done') => request<Fix[]>(`${B}?status=${status}`),
  mine: (date: string) => request<Fix | null>(`${B}mine/?date=${date}`),
  send: (body: { date: string; kind: FixKind; time_in: string | null; time_out: string | null; reason: string }) => request<Fix>(B, { method: 'POST', body: JSON.stringify(body) }),
  decide: (id: number, decision: 'approve' | 'reject', note: string) => request<Fix>(`${B}${id}/`, { method: 'PUT', body: JSON.stringify({ decision, note }) }),
}
const KIND: Record<FixKind, string> = { in: 'Quên chấm vào', out: 'Quên chấm ra', both: 'Quên cả vào và ra' }
const ddmm = (d: string) => d.split('-').reverse().slice(0, 2).join('/')
const field = 'h-11 w-full rounded-xl! border border-line-2! bg-surface px-3 text-base text-ink outline-none! focus:border-primary! focus:shadow-ring'

/** Under a picked day of the own month: the button (or the state of the request already sent). */
export function FixEntry({ d, fix, onChanged }: { d: MonthDay; fix: Fix | null; onChanged: () => void }) {
  const [open, setOpen] = useState(false)
  const forgot = d.status === 'missing_in' || d.status === 'missing_out' || (d.status === 'none' && d.weekday !== 0)
  if (fix) return (
    <div className="mt-3 rounded-xl bg-surface-2 p-3 text-sm">
      <div className="flex items-center gap-2"><b className="text-ink">Giải trình</b>
        <Badge tone={fix.status === 'approved' ? 'success' : fix.status === 'rejected' ? 'danger' : 'probation'}>{fix.status === 'approved' ? 'HCNS đã duyệt' : fix.status === 'rejected' ? 'Bị từ chối' : 'Chờ HCNS duyệt'}</Badge></div>
      <p className="m-0 mt-1 text-ink-2">{KIND[fix.kind]}{fix.time_in ? ` · vào ${fix.time_in}` : ''}{fix.time_out ? ` · ra ${fix.time_out}` : ''}</p>
      {fix.note && <p className="m-0 mt-1 text-ink-3">{fix.decided_by}: {fix.note}</p>}
      {fix.status === 'rejected' && <button type="button" onClick={() => setOpen(true)} className="mt-2 cursor-pointer border-0 bg-transparent p-0 text-sm font-medium text-primary">Gửi lại</button>}
      {open && <FixSheet d={d} onClose={() => setOpen(false)} onSent={() => { setOpen(false); onChanged() }} />}
    </div>)
  if (!forgot) return null
  return (
    <div className="mt-3 border-t border-line pt-3">
      <button type="button" onClick={() => setOpen(true)} className="flex h-11 w-full cursor-pointer items-center justify-center rounded-xl! border border-primary/40 bg-primary-transparent px-4 text-sm font-semibold text-primary active:opacity-80">Giải trình quên chấm</button>
      {open && <FixSheet d={d} onClose={() => setOpen(false)} onSent={() => { setOpen(false); onChanged() }} />}
    </div>)
}

/** Own month: reads my explanation of the picked day, then shows the button / state. */
export function FixDay({ d, reload }: { d: MonthDay; reload: () => void }) {
  const [fix, setFix] = useState<Fix | null | undefined>(undefined)
  const [n, setN] = useState(0)
  useEffect(() => { let on = true; setFix(undefined); fixApi.mine(d.date).then(r => { if (on) setFix(r) }).catch(() => { if (on) setFix(null) }); return () => { on = false } }, [d.date, n])
  if (fix === undefined) return null
  return <FixEntry d={d} fix={fix} onChanged={() => { setN(x => x + 1); reload() }} />
}

/** The form (bottom sheet on a phone): what was forgotten, the real time, a reason. Sent to HCNS. */
export function FixSheet({ d, onClose, onSent }: { d: MonthDay; onClose: () => void; onSent: () => void }) {
  const [kind, setKind] = useState<FixKind>(d.status === 'missing_out' ? 'out' : d.status === 'missing_in' ? 'in' : 'both')
  const [tin, setTin] = useState(''), [tout, setTout] = useState(''), [why, setWhy] = useState(''), [busy, setBusy] = useState(false)
  const needIn = kind !== 'out', needOut = kind !== 'in'
  const ok = (!needIn || tin) && (!needOut || tout) && why.trim().length >= 10 && (!(needIn && needOut) || tin < tout)
  async function send() {
    setBusy(true)
    try { await fixApi.send({ date: d.date, kind, time_in: needIn ? tin : null, time_out: needOut ? tout : null, reason: why.trim() }); toast('Đã gửi HCNS'); onSent() }
    catch (e) { toast(errorText(e, 'Không gửi được'), 'danger') } finally { setBusy(false) }
  }
  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/40 sm:items-center" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div role="dialog" aria-label="Giải trình quên chấm công" className="w-full max-w-md space-y-3 rounded-t-2xl bg-surface p-4 shadow-pop sm:rounded-2xl">
        <div className="flex items-center"><h3 className="m-0 flex-1 text-base font-semibold text-ink">Giải trình quên chấm</h3><button type="button" aria-label="Đóng" onClick={onClose} className="size-8 cursor-pointer border-0 bg-transparent text-xl text-ink-3">×</button></div>
        <p className="m-0 text-sm text-ink-3">Ngày {ddmm(d.date)}{d.check_in ? ` · đã có vào ${d.check_in}` : ''}{d.check_out ? ` · đã có ra ${d.check_out}` : ''}. Gửi cho HCNS xem xét.</p>
        <div className="grid grid-cols-3 gap-1.5">
          {(['in', 'out', 'both'] as const).map(k => <button key={k} type="button" onClick={() => setKind(k)} aria-pressed={kind === k}
            className={cx('min-h-11 cursor-pointer rounded-xl! border px-1 text-[13px] font-medium', kind === k ? 'border-primary bg-primary-transparent text-primary' : 'border-line-2 bg-surface text-ink-2')}>{KIND[k]}</button>)}
        </div>
        <div className="grid grid-cols-2 gap-3">
          {needIn && <label className="grid gap-1 text-[13px] font-medium text-ink">Giờ vào thực tế<input type="time" className={field} value={tin} onChange={e => setTin(e.target.value)} /></label>}
          {needOut && <label className="grid gap-1 text-[13px] font-medium text-ink">Giờ ra thực tế<input type="time" className={field} value={tout} onChange={e => setTout(e.target.value)} /></label>}
        </div>
        <label className="grid gap-1 text-[13px] font-medium text-ink">Lý do<textarea className={cx(field, 'h-24 resize-none py-2')} maxLength={500} placeholder="Ví dụ: điện thoại hết pin, đi gặp khách…" value={why} onChange={e => setWhy(e.target.value)} /></label>
        {needIn && needOut && tin && tout && tin >= tout && <p className="m-0 text-sm text-red-600">Giờ ra phải sau giờ vào.</p>}
        <div className="flex gap-2 pt-1 [&>button]:flex-1"><Button disabled={busy} onClick={onClose}>Hủy</Button><Button variant="primary" disabled={busy || !ok} onClick={() => void send()}>{busy ? 'Đang gửi…' : 'Gửi HCNS'}</Button></div>
      </div>
    </div>)
}

/** "Duyệt chấm công → Giải trình": HCNS / CEO / admin read the text and decide. */
export function FixInbox({ onCount }: { onCount?: (n: number) => void }) {
  const [view, setView] = useState<'pending' | 'done'>('pending'), [items, setItems] = useState<Fix[] | null>(null), [no, setNo] = useState<Fix | null>(null), [note, setNote] = useState('')
  const load = (v = view) => fixApi.list(v).then(r => { setItems(r); if (v === 'pending') onCount?.(r.length) }).catch(() => setItems([]))
  const [seen, setSeen] = useState(false)
  if (!seen) { setSeen(true); void load() }
  async function decide(f: Fix, decision: 'approve' | 'reject', why = '') {
    try { await fixApi.decide(f.id, decision, why); toast(decision === 'approve' ? 'Đã duyệt, giờ đã vào bảng công' : 'Đã từ chối'); setNo(null); setNote(''); void load() }
    catch (e) { toast(errorText(e, 'Không xử lý được'), 'danger') }
  }
  return (
    <div>
      <div className="flex gap-1 border-b border-line px-3 py-2">{([['pending', 'Chờ duyệt'], ['done', 'Đã xử lý']] as const).map(([k, l]) =>
        <button key={k} type="button" onClick={() => { setView(k); setItems(null); void load(k) }} className={cx('cursor-pointer rounded-lg border-0 px-3 py-1 text-sm font-medium', view === k ? 'bg-primary-transparent text-primary' : 'bg-transparent text-ink-2')}>{l}</button>)}</div>
      {!items ? <p className="px-4 py-6 text-sm text-ink-3">Đang tải…</p> : !items.length ? <p className="px-4 py-6 text-sm text-ink-3">{view === 'pending' ? 'Không có giải trình nào đang chờ.' : 'Chưa có giải trình nào được xử lý.'}</p>
        : <div className="divide-y divide-line">{items.map(f => (
          <div key={f.id} className="grid gap-1 px-4 py-3 text-sm">
            <div className="flex flex-wrap items-baseline gap-x-3"><b className="text-ink">{f.full_name}</b><span className="text-ink-3">{f.employee_code}</span>
              <span className="text-ink-2">Ngày {ddmm(f.date)} · {KIND[f.kind]}{f.time_in ? ` · vào ${f.time_in}` : ''}{f.time_out ? ` · ra ${f.time_out}` : ''}</span>
              <span className="ml-auto text-xs text-ink-3">gửi {f.created_at}</span></div>
            <p className="m-0 rounded-lg bg-surface-2 px-3 py-2 text-ink-2">{f.reason}</p>
            {f.status === 'pending' ? <div className="flex flex-wrap items-center gap-2 pt-1">
              {no?.id === f.id ? <><input autoFocus className="h-9 min-w-56 flex-1 rounded-lg! border border-line-2! bg-surface px-3 text-sm" placeholder="Lý do từ chối (bắt buộc)" value={note} onChange={e => setNote(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && note.trim()) void decide(f, 'reject', note.trim()) }} />
                <Button size="sm" variant="primary" disabled={!note.trim()} onClick={() => void decide(f, 'reject', note.trim())}>Xác nhận từ chối</Button><Button size="sm" variant="ghost" onClick={() => setNo(null)}>Hủy</Button></>
                : <><Button size="sm" icon="check" onClick={() => void decide(f, 'approve')}>Duyệt</Button><Button size="sm" icon="close" className="text-danger" onClick={() => { setNo(f); setNote('') }}>Từ chối</Button></>}</div>
              : <div className="flex items-center gap-2 text-xs"><Badge tone={f.status === 'approved' ? 'success' : 'danger'}>{f.status === 'approved' ? 'Đã duyệt' : 'Đã từ chối'}</Badge><span className="text-ink-3">{f.decided_by} · {f.decided_at}{f.note ? ` · ${f.note}` : ''}</span></div>}
          </div>))}</div>}
    </div>)
}
