// ADR-0154 (bổ sung 17/12/2026, mockup thiet-lap-cham-cong.html đã duyệt): Thiết lập chấm công.
// Cách chấm: bấm thẻ → hỏi lại → lưu ngay. Giờ làm (Chấm từ mã, Vào ca, Hết ca, Cho phép muộn) có nút Lưu riêng,
// chỉ hiện khi có thay đổi. Giờ ở đây là luật muộn/sớm chung cho Hôm nay, Lịch sử và Bảng công.
import { useEffect, useState } from 'react'
import { AppIcon } from '../components/AppIcon'
import { Button, toast } from '../ui/kit'
import { cx } from '../ui/tw'
import { errorText } from '../taskboard/api'
import { INP, useConfirm } from '../taskboard/shared'
import { type ClockConfig, clockApi } from './api'

type Mode = 'quick' | 'finger' | 'full'
export const MODES: { key: Mode; title: string; level: number; blocks: string; needs: string }[] = [
  { key: 'quick', title: 'Chấm nhanh', level: 1, blocks: 'Chặn chấm ở nhà', needs: 'Wifi công ty' },
  { key: 'finger', title: 'Vân tay', level: 2, blocks: 'Chặn chấm hộ', needs: 'Wifi + 1 điện thoại đăng ký' },
  { key: 'full', title: 'Vân tay + selfie', level: 3, blocks: 'Chặn nhờ máy người khác', needs: 'Như Vân tay + chụp ảnh' },
]
const modeOf = (c: ClockConfig): Mode => (c.quick_mode ? 'quick' : c.selfie_required ? 'full' : 'finger')
const H = 'm-0 text-sm font-semibold text-ink'
type Hours = Pick<ClockConfig, 'required_from_code' | 'work_start' | 'work_end' | 'late_grace'> & { pm_start: string }
const hoursOf = (c: ClockConfig): Hours => ({ required_from_code: c.required_from_code, work_start: c.work_start, pm_start: c.pm_start ?? '13:30', work_end: c.work_end, late_grace: c.late_grace ?? 3 })

export function ClockModeCards({ cfg, onChange }: { cfg: ClockConfig; onChange: (c: ClockConfig) => void }) {
  const [confirm, confirmUi] = useConfirm()
  const mode = modeOf(cfg)
  const pick = async (m: Mode) => {
    if (m === mode) return
    const t = MODES.find(x => x.key === m)!
    const extra = m === 'quick' ? ' Ai đang dùng wifi công ty là chấm được, không cần điện thoại đăng ký.' : ' Ai chưa đăng ký điện thoại sẽ phải đăng ký trước khi chấm.'
    if (!await confirm(`Đổi cả công ty sang "${t.title}"?${extra}`, { confirmLabel: 'Đổi' })) return
    const body = { quick_mode: m === 'quick', selfie_required: m === 'full' }
    try { await clockApi.saveConfig(body); onChange({ ...cfg, ...body }); toast(`Đã đổi sang ${t.title}`) }
    catch (e) { toast(errorText(e, 'Không đổi được'), 'danger') }
  }
  return (
    <section className="grid gap-2.5">
      {confirmUi}
      <h3 className={H}>Cách chấm công</h3>
      <div className="grid gap-2 md:grid-cols-3">
        {MODES.map(m => {
          const on = mode === m.key
          return (
            <button key={m.key} type="button" aria-pressed={on} onClick={() => pick(m.key)}
              className={cx('relative flex cursor-pointer flex-col items-stretch gap-1 rounded-xl! border bg-surface px-3 py-2.5 text-left transition-colors', on ? 'border-primary bg-primary/5 ring-1 ring-primary' : 'border-line hover:border-line-2 hover:bg-surface-2/60')}>
              <span className="flex w-full items-center gap-2"><b className="text-sm text-ink">{m.title}</b>
                {on
                  ? <span className="ml-auto inline-flex items-center gap-1 rounded-full bg-primary px-2 py-0.5 text-[11px] font-medium text-white"><AppIcon name="check" size={11} />Đang dùng</span>
                  : <span className="ml-auto flex gap-0.5" aria-label={`Mức ${m.level}/3`}>{[1, 2, 3].map(i => <span key={i} className={cx('h-1.5 w-3 rounded-full', i <= m.level ? 'bg-ink-3' : 'bg-line-2')} />)}</span>}
              </span>
              <span className="text-[13px] text-ink-2">{m.blocks}</span>
              <span className="text-xs text-ink-3">{m.needs}</span>
            </button>
          )
        })}
      </div>
    </section>
  )
}

export function ClockHours({ cfg, onChange }: { cfg: ClockConfig; onChange: (c: ClockConfig) => void }) {
  const [h, setH] = useState<Hours>(hoursOf(cfg)), [busy, setBusy] = useState(false)
  useEffect(() => { setH(hoursOf(cfg)) }, [cfg])
  const dirty = JSON.stringify(h) !== JSON.stringify(hoursOf(cfg))
  const save = async () => {
    setBusy(true)
    try { await clockApi.saveConfig(h); onChange({ ...cfg, ...h }); toast('Đã lưu giờ làm') }
    catch (e) { toast(errorText(e, 'Không lưu được'), 'danger') }
    setBusy(false)
  }
  return (
    <section className="grid gap-2.5">
      <h3 className={H}>Giờ làm</h3>
      <div className="flex flex-wrap items-end gap-2 rounded-xl border border-line p-3">
        <label className="block w-32 text-xs text-ink-3">Chấm từ mã<input className={cx(INP, 'mt-1')} value={h.required_from_code} onChange={e => setH(x => ({ ...x, required_from_code: e.target.value }))} placeholder="MRE003" /></label>
        <label className="block w-[7.5rem] text-xs text-ink-3">Vào ca sáng<input type="time" className={cx(INP, 'mt-1')} value={h.work_start} onChange={e => setH(x => ({ ...x, work_start: e.target.value }))} /></label>
        <label className="block w-[7.5rem] text-xs text-ink-3">Vào ca chiều<input type="time" className={cx(INP, 'mt-1')} value={h.pm_start} onChange={e => setH(x => ({ ...x, pm_start: e.target.value }))} /></label>
        <label className="block w-[7.5rem] text-xs text-ink-3">Hết ca<input type="time" className={cx(INP, 'mt-1')} value={h.work_end} onChange={e => setH(x => ({ ...x, work_end: e.target.value }))} /></label>
        <label className="block w-28 text-xs text-ink-3">Cho phép muộn
          <span className="relative mt-1 block"><input type="number" min={0} max={60} className={cx(INP, 'pr-10 tabular-nums')} value={h.late_grace}
            onChange={e => setH(x => ({ ...x, late_grace: Math.max(0, Math.min(60, Math.round(Number(e.target.value) || 0))) }))} />
            <span className="pointer-events-none absolute inset-y-0 right-3 grid place-items-center text-xs text-ink-3">phút</span></span></label>
        <div className="ml-auto flex items-center gap-2">
          {dirty
            ? <><Button variant="ghost" onClick={() => setH(hoursOf(cfg))}>Huỷ</Button><Button variant="primary" busy={busy} onClick={save}>Lưu</Button></>
            : <span className="inline-flex items-center gap-1 text-xs text-ink-3"><AppIcon name="check" size={13} />Đã lưu</span>}
        </div>
      </div>
    </section>
  )
}
