import { useCallback, useEffect, useState } from 'react'
import { api } from '../api'
import type { CareerInput, CareerLog as Log, CareerMilestone, CareerPeriod } from '../types'
import { MARKET_LABELS } from '../components/PlatformIcons'
import { AppIcon } from '../components/AppIcon'
import { Button, EmptyState, Notice, Skeleton, surface, toast, Select } from '../ui/kit'
import { cx, field } from '../ui/tw'
import { rankLabels } from './presentation'

// ADR-0168 (user 18/12/2026: "nhật ký sự nghiệp, từng ở vị trí nào, thị trường nào"). Periods the system saw are built
// from its own history; HR/CEO add the years before it by hand. The person, their Leaders, HR and CEO read it.

const day = (value: string) => value.split('-').reverse().join('/')
const span = (p: CareerPeriod) => p.current ? (p.from ? `${day(p.from)} – nay` : 'Đến nay')
  : p.from && p.to ? `${day(p.from)} – ${day(p.to)}` : p.to ? `Trước ${day(p.to)}` : p.from ? `Từ ${day(p.from)}` : 'Chưa ghi ngày'
/** "1 năm 3 tháng", only when both ends are known. */
function length(p: CareerPeriod) {
  if (!p.from) return ''
  const a = new Date(p.from), b = p.to ? new Date(p.to) : new Date()
  if (p.to) b.setDate(b.getDate() + 1) // the last day counts
  const months = (b.getFullYear() - a.getFullYear()) * 12 + b.getMonth() - a.getMonth() - (b.getDate() < a.getDate() ? 1 : 0)
  if (months < 1) return `${Math.max(1, Math.round((b.getTime() - a.getTime()) / 86400000))} ngày`
  return [Math.floor(months / 12) ? `${Math.floor(months / 12)} năm` : '', months % 12 ? `${months % 12} tháng` : ''].filter(Boolean).join(' ')
}
const roleOf = (p: CareerPeriod) => ['leader', 'ceo', 'manager'].includes(p.rank) ? rankLabels[p.rank] : [p.job_title, p.second_job_title].filter(Boolean).join(' + ') || 'Chưa ghi vị trí'
const MILESTONE: Record<CareerMilestone['kind'], { label: string; dot: string }> = {
  joined: { label: 'Nhận việc', dot: 'bg-primary' }, official: { label: 'Lên Chính thức', dot: 'bg-success' }, paused: { label: 'Tạm nghỉ', dot: 'bg-info' },
  reactivated: { label: 'Làm việc lại', dot: 'bg-success' }, terminated: { label: 'Nghỉ việc', dot: 'bg-danger' },
}
/** "Philippines · Team EDU"; a Team named after its market is said once. */
function placeText({ market, team_name }: { market: string; team_name: string }) {
  const text = MARKET_LABELS[market] ?? market
  return team_name === text ? text : [text, team_name && `Team ${team_name}`].filter(Boolean).join(' · ')
}
const BLANK: CareerInput = { from: '', to: '', job_title: '', team_name: '', market: '', note: '' }

export function CareerLog({ uuid, name }: { uuid: string; name?: string }) {
  const [log, setLog] = useState<Log | null>(null)
  const [error, setError] = useState('')
  const [editing, setEditing] = useState<{ uuid: string | null; form: CareerInput } | null>(null)
  const [removing, setRemoving] = useState('')
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => api.career(uuid).then(setLog).catch((reason) => setError(reason instanceof Error ? reason.message : 'Không tải được nhật ký.')), [uuid])
  useEffect(() => { void load() }, [load])

  async function run(action: () => Promise<Log>, done: string) {
    setBusy(true); setError('')
    try { setLog(await action()); setEditing(null); setRemoving(''); toast(done) }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Không lưu được.') }
    finally { setBusy(false) }
  }

  if (!log) return error ? <Notice>{error}</Notice> : <div className={cx(surface, 'grid gap-4 p-5')} aria-busy="true">{[0, 1, 2].map((key) => <div key={key} className="grid gap-2"><Skeleton className="h-4 w-40"/><Skeleton className="h-3 w-56"/></div>)}</div>

  // One line of time, newest first; a milestone sits above the period that starts on the same day.
  const items = [
    ...log.periods.map((period, index) => ({ key: `p${index}`, at: period.current ? '9999' : period.to ?? period.from ?? '', order: 1, period, milestone: null as CareerMilestone | null })),
    ...log.milestones.map((milestone, index) => ({ key: `m${index}`, at: milestone.date, order: 0, period: null as CareerPeriod | null, milestone })),
  ].sort((a, b) => b.at.localeCompare(a.at) || a.order - b.order)
  const form = editing?.form ?? BLANK
  const set = (patch: Partial<CareerInput>) => setEditing((current) => current && { ...current, form: { ...current.form, ...patch } })

  const editor = <form className="grid gap-3 rounded-xl border border-primary/40 bg-surface p-4 shadow-xs" aria-label={editing?.uuid ? 'Sửa giai đoạn' : 'Thêm giai đoạn'}
    onSubmit={(event) => { event.preventDefault(); if (editing) void run(() => api.saveCareer(uuid, editing.uuid, { ...form, from: form.from || null, to: form.to || null }), editing.uuid ? 'Đã sửa giai đoạn.' : 'Đã thêm giai đoạn.') }}>
    <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
      <label className={field.label}>Từ ngày<input type="date" autoFocus className={field.input} value={form.from ?? ''} onChange={(event) => set({ from: event.target.value })}/></label>
      <label className={field.label}>Đến ngày<input type="date" className={field.input} value={form.to ?? ''} onChange={(event) => set({ to: event.target.value })}/></label>
      <label className={field.label}>Vị trí<input className={field.input} list="career-titles" maxLength={120} placeholder="VD: Ads Facebook" value={form.job_title} onChange={(event) => set({ job_title: event.target.value })}/></label>
      <label className={field.label}>Thị trường<Select className={field.select} value={form.market} onChange={(event) => set({ market: event.target.value })}><option value="">Không ghi</option>{Object.entries(MARKET_LABELS).map(([code, text]) => <option key={code} value={code}>{text}</option>)}</Select></label>
      <label className={field.label}>Team<input className={field.input} list="career-teams" maxLength={120} value={form.team_name} onChange={(event) => set({ team_name: event.target.value })}/></label>
      <label className={field.label}>Ghi chú<input className={field.input} maxLength={300} value={form.note} onChange={(event) => set({ note: event.target.value })}/></label>
      <datalist id="career-titles">{log.job_titles?.map((item) => <option key={item} value={item}/>)}</datalist>
      <datalist id="career-teams">{log.team_names?.map((item) => <option key={item} value={item}/>)}</datalist>
    </div>
    <div className="flex justify-end gap-2"><Button size="sm" disabled={busy} onClick={() => setEditing(null)}>Hủy</Button><Button size="sm" type="submit" variant="primary" busy={busy} disabled={!form.job_title.trim() && !form.market && !form.team_name.trim()}>Lưu</Button></div>
  </form>

  return <section className={cx(surface, 'min-w-0')} aria-label="Nhật ký sự nghiệp">
    <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-3">
      <h3 className="text-sm font-semibold text-ink">Nhật ký sự nghiệp{name && <span className="sr-only"> của {name}</span>}</h3>
      {log.can_edit && !editing && <Button size="sm" icon="plus" onClick={() => { setError(''); setEditing({ uuid: null, form: BLANK }) }}>Thêm giai đoạn cũ</Button>}
    </header>
    <div className="grid gap-4 p-5 max-sm:p-4">
      {error && <Notice onClose={() => setError('')}>{error}</Notice>}
      {editing && !editing.uuid && editor}
      {!items.length ? <EmptyState icon="progress" title="Chưa có gì trong nhật ký"/> : <ol className="grid">
        {items.map(({ key, period, milestone }, index) => {
          const last = index === items.length - 1
          const rail = <span aria-hidden="true" className="relative flex justify-center self-stretch">{!last && <span className="absolute top-3 -bottom-2 w-px bg-line-2"/>}
            <span className={cx('relative mt-1.5 rounded-full ring-4 ring-surface', milestone ? cx('size-2', MILESTONE[milestone.kind].dot) : period?.current ? 'size-3 bg-primary' : 'size-3 border-2 border-line-2 bg-surface')}/></span>
          if (milestone) return <li key={key} className="grid grid-cols-[20px_minmax(0,1fr)] gap-3 pb-5">{rail}
            <p className="text-[13px] leading-5 text-ink-2"><strong className="font-semibold text-ink">{MILESTONE[milestone.kind].label}</strong> <span className="tabular-nums">{day(milestone.date)}</span>{milestone.note && <span className="text-ink-3"> · {milestone.note}</span>}</p></li>
          const p = period!
          if (editing?.uuid && editing.uuid === p.uuid) return <li key={key} className="pb-5">{editor}</li>
          const places = [{ team_name: p.team_name, market: p.market }, ...p.extra].filter((place) => place.team_name || place.market)
          return <li key={key} className="group grid grid-cols-[20px_minmax(0,1fr)] gap-3 pb-6">{rail}
            <div className="grid min-w-0 gap-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <strong className={cx('font-semibold text-ink', p.current ? 'text-base' : 'text-sm')}>{roleOf(p)}</strong>
                {p.rank === 'captain' && <span className="rounded bg-primary-transparent px-1.5 text-[11px] font-semibold text-primary">Trưởng nhóm</span>}
                {p.current && <span className="rounded bg-success-transparent px-1.5 text-[11px] font-semibold text-success">Hiện tại</span>}
                {log.can_edit && p.source === 'manual' && <span className="ml-auto flex gap-1">
                  {removing === p.uuid ? <><Button size="sm" disabled={busy} onClick={() => setRemoving('')}>Giữ lại</Button><Button size="sm" variant="danger" busy={busy} onClick={() => void run(() => api.removeCareer(uuid, p.uuid!), 'Đã xóa giai đoạn.')}>Xóa</Button></>
                    : <><button type="button" aria-label={`Sửa giai đoạn ${span(p)}`} className="grid size-7 cursor-pointer place-items-center rounded-md! text-ink-3 hover:bg-surface-2 hover:text-ink" onClick={() => { setError(''); setEditing({ uuid: p.uuid, form: { from: p.from ?? '', to: p.to ?? '', job_title: p.job_title, team_name: p.team_name, market: p.market, note: p.note } }) }}><AppIcon name="edit" size={14}/></button>
                      <button type="button" aria-label={`Xóa giai đoạn ${span(p)}`} className="grid size-7 cursor-pointer place-items-center rounded-md! text-ink-3 hover:bg-danger-transparent hover:text-danger" onClick={() => setRemoving(p.uuid!)}><AppIcon name="trash" size={14}/></button></>}
                </span>}
              </div>
              <p className="text-[13px] text-ink-2 tabular-nums">{span(p)}{length(p) && <span className="text-ink-3"> · {length(p)}</span>}</p>
              {places.length > 0 && <ul className="mt-0.5 flex flex-wrap gap-1.5">{places.map((place, n) => <li key={n} className="rounded-md bg-surface-2 px-2 py-0.5 text-[12.5px] text-ink ring-1 ring-line ring-inset">{placeText(place)}</li>)}</ul>}
              {p.note && <p className="text-[13px] text-ink-3">{p.note}</p>}
            </div></li>
        })}
      </ol>}
    </div>
  </section>
}
