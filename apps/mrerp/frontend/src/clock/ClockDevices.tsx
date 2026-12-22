// ADR-0154 (bổ sung 17/12/2026): "Nhân sự & thiết bị" — bấm số thiết bị của một người để xem từng máy (tên máy, iOS/Android,
// trình duyệt, ngày đăng ký, dùng gần nhất, khoá, số lần chấm, IP) và gỡ đúng một máy. Dùng khi một người lỡ đăng ký
// điện thoại của người khác (ví dụ quản trị mở Chấm công trên máy của MRE061).
import { useCallback, useEffect, useState } from 'react'
import { AppIcon } from '../components/AppIcon'
import { Button, toast } from '../ui/kit'
import { cx } from '../ui/tw'
import { errorText } from '../taskboard/api'
import { useConfirm } from '../taskboard/shared'
import { type ClockDevice, type ClockPerson, clockApi } from './api'

/** "SM-N986N · Android Chrome" → model / hệ điều hành / trình duyệt. */
export function deviceParts(label: string) {
  const [model, rest] = label.includes(' · ') ? label.split(' · ') : [null, label]
  const words = rest.split(' ')
  const browser = words.length > 1 ? words.at(-1)! : '—'
  const kind = words.slice(0, -1).join(' ') || rest
  const os = /iphone|ipad|ios|mac/i.test(kind) ? 'iOS' : /android/i.test(kind) ? 'Android' : kind
  return { name: model ?? kind, os, browser }
}
const STATUS: Record<string, [string, string]> = {
  approved: ['Đang dùng', 'bg-emerald-50 text-emerald-700'], pending: ['Chờ duyệt', 'bg-amber-50 text-amber-700'],
  replaced: ['Đã thay', 'bg-gray-100 text-gray-600'], blocked: ['Bị từ chối', 'bg-red-50 text-red-700'],
}
const when = (t: string | null) => {
  if (!t) return '—'
  const v = new Date(new Date(t).getTime() + 7 * 3600000).toISOString() // giờ Việt Nam
  return `${v.slice(8, 10)}/${v.slice(5, 7)} ${v.slice(11, 16)}`
}

export function DeviceList({ person, onClose, onChanged }: { person: ClockPerson; onClose: () => void; onChanged: () => void }) {
  const [list, setList] = useState<ClockDevice[] | null>(null)
  const [confirm, confirmUi] = useConfirm()
  const load = useCallback(() => clockApi.devices({ employee_id: person.id }).then(setList).catch(e => { toast(errorText(e, 'Không tải được'), 'danger'); setList([]) }), [person.id])
  useEffect(() => { load() }, [load])
  const remove = async (d: ClockDevice) => {
    if (!await confirm(`Gỡ ${d.label} khỏi ${person.full_name} (${person.employee_code})? Máy này phải đăng ký lại mới chấm được.`, { danger: true, confirmLabel: 'Gỡ máy' })) return
    try { await clockApi.removeDevice(d.id); toast('Đã gỡ máy'); await load(); onChanged() } catch (e) { toast(errorText(e, 'Không gỡ được'), 'danger') }
  }
  return (
    <div className="fixed inset-0 z-[60] flex items-end bg-black/40 md:items-center md:justify-center" onClick={onClose}>
      <div role="dialog" aria-label={`Thiết bị của ${person.full_name}`} className="max-h-[92vh] w-full overflow-auto rounded-t-2xl bg-surface p-4 shadow-xl md:max-w-lg md:rounded-2xl" onClick={e => e.stopPropagation()}>
        {confirmUi}
        <div className="mb-3 flex items-start gap-2">
          <div className="min-w-0 flex-1"><b className="text-ink">{person.full_name}</b> <span className="text-xs text-ink-3">{person.employee_code}</span>
            <div className="text-xs text-ink-3">{person.department_name || '—'}</div></div>
          <button type="button" onClick={onClose} className="cursor-pointer border-0 bg-transparent px-1 text-lg leading-none text-ink-3" aria-label="Đóng">×</button>
        </div>
        {!list ? <p className="m-0 py-4 text-sm text-ink-3">Đang tải…</p> : !list.length ? <p className="m-0 py-4 text-sm text-ink-3">Chưa có máy nào.</p> : (
          <ul className="m-0 grid list-none gap-2 p-0">
            {list.map(d => {
              const p = deviceParts(d.label), [st, stc] = STATUS[d.status] ?? [d.status, 'bg-gray-100 text-gray-600']
              return (
                <li key={d.id} className="rounded-xl border border-line p-3">
                  <div className="flex items-center gap-2">
                    <AppIcon name="monitor" size={16} />
                    <b className="min-w-0 flex-1 truncate text-sm text-ink">{p.name}</b>
                    <span className={cx('rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap', stc)}>{st}</span>
                  </div>
                  <dl className="m-0 mt-2 grid grid-cols-[7rem_1fr] gap-x-3 gap-y-1 text-[13px]">
                    <dt className="text-ink-3">Hệ điều hành</dt><dd className="m-0 text-ink">{p.os}</dd>
                    <dt className="text-ink-3">Trình duyệt</dt><dd className="m-0 text-ink">{p.browser}</dd>
                    <dt className="text-ink-3">Đăng ký</dt><dd className="m-0 text-ink tabular-nums">{when(d.first_seen)}</dd>
                    <dt className="text-ink-3">Dùng gần nhất</dt><dd className="m-0 text-ink tabular-nums">{when(d.last_seen ?? null)}</dd>
                    <dt className="text-ink-3">Khoá</dt><dd className="m-0 text-ink">{d.has_passkey ? `Face ID / vân tay · ${when(d.passkey_at ?? null)}` : 'Chưa tạo'}</dd>
                    <dt className="text-ink-3">Số lần chấm</dt><dd className="m-0 text-ink tabular-nums">{d.punches ?? 0}{d.last_ip ? ` · IP gần nhất ${d.last_ip}` : ''}</dd>
                    {d.reason && <><dt className="text-ink-3">Lý do</dt><dd className="m-0 text-ink">{d.reason}</dd></>}
                  </dl>
                  <div className="mt-2 flex justify-end"><Button size="sm" icon="trash" className="text-danger" onClick={() => remove(d)}>Gỡ máy này</Button></div>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </div>
  )
}
