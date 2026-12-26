// Bảng công kiểu lưới tháng, theo mẫu Sheet "BẢNG CÔNG THÁNG" của HR (16/12/2026).
// ERP tự điền ký hiệu từng ngày (giờ chấm, đơn nghỉ, Thử việc/Chính thức, ngày nhận việc); HR bấm ô để sửa.
// The day marks and what each one credits live in MARKS: totals are computed from it, never hard-coded per column.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { request } from '../api'
import { cx } from '../ui/tw'
import { Combobox } from '../ui/combobox'
import { Button, Notice, SearchField, Select, Skeleton, control, toast } from '../ui/kit'

import { MARKS, autoTotals, markForTimes, markLabel, readTime, sheetTotals, type SheetDay, type SheetRow, type Shift, type TotalKey, type Totals } from './sheetTotals'
export { MARKS, autoTotals, sheetTotals, type SheetCell, type SheetDay, type SheetRow, type TotalKey, type Totals } from './sheetTotals'
import { ExportDialog } from './SheetExport'
export type SheetData = {
  month: string; today: string; standard: number; cutoff: string; days: SheetDay[]; rows: SheetRow[]
  teams: string[]; blocks: string[]; scope: 'all' | 'team' | 'self'; can_edit?: boolean
  /** the Administrator only: may set the Vào / Ra of a day; `shift` lets the screen show the mark they give */
  can_edit_times?: boolean; shift?: Shift
}
/** Vào / Ra to set; null = back to what the clock recorded */
export type TimeEdit = { in: string; out: string } | null

const parseNum = (s: string) => { const v = Number(s.trim().replace(',', '.')); return s.trim() === '' ? null : Number.isFinite(v) && v >= 0 && v <= 31 ? Math.round(v * 2) / 2 : NaN }

const WD = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7']
const num = (n: number) => (n ? n.toLocaleString('vi-VN', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : '–')
const key = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase()
const SUM: [keyof Totals, string][] = [['official', 'Ngày công chính thức'], ['probation', 'Ngày công thử việc'], ['t3', 'Thử việc 3 ngày đầu'],
  ['leave', 'Phép SD'], ['holiday', 'Ngày lễ'], ['total', 'Tổng'], ['late', 'Muộn'], ['early', 'Về sớm'], ['np', 'Muộn/sớm KP'], ['off', 'Số ngày nghỉ'], ['off_np', 'Nghỉ KP']]

const hd = 'sticky top-0 z-[2] border-b border-r border-line bg-surface-2 px-1.5 text-center text-[11px] font-semibold leading-tight text-ink-2'
const cell = 'border-b border-r border-line px-1 text-center text-[12.5px] tabular-nums whitespace-nowrap'

export type SheetBar = {
  /** controls shown in the sheet's own bar, before the Team filter (Tháng, Kỳ xem) and after the last button (Nhập Excel) */
  lead?: ReactNode; tail?: ReactNode
  /** the Team filter held by the screen, so it survives a change of month or period */
  team?: string; onTeam?: (name: string) => void
}

export function AttendanceSheet({ data, canEdit, onEdit, onEditTotal, title, full, lead, tail, team: heldTeam, onTeam }: SheetBar & {
  data: SheetData; canEdit: boolean; title?: string
  /** the whole month when `data` is one week of it (Kỳ xem), so "Xuất" can still give the month */
  full?: SheetData
  /** mark null = what ERP fills in; times only when the Administrator changed them */
  onEdit?: (rowId: string, date: string, mark: string | null, note: string, times?: TimeEdit) => void
  /** value null = back to what ERP counts */
  onEditTotal?: (rowId: string, key: TotalKey, value: number | null) => void
}) {
  const [typing, setTyping] = useState<{ row: string; key: TotalKey; text: string } | null>(null), [log, setLog] = useState(false), [exporting, setExporting] = useState(false)
  const [ownTeam, setOwnTeam] = useState(''), [block, setBlock] = useState(''), [q, setQ] = useState(''), [profile, setProfile] = useState(false)
  const [open, setOpen] = useState<{ row: SheetRow; day: SheetDay; x: number; y: number } | null>(null)
  // User 18/12/2026: hover a day HR changed (green dot) to read why.
  const [tip, setTip] = useState<{ note: string; x: number; y: number } | null>(null)
  const wanted = heldTeam ?? ownTeam, team = data.teams.includes(wanted) ? wanted : '', setTeam = onTeam ?? setOwnTeam
  const rows = useMemo(() => data.rows.filter(r => (!team || r.team === team) && (!block || r.block === block) &&
    (!q || key(`${r.name} ${r.code}`).includes(key(q)))), [data.rows, team, block, q])
  const [, mm, yy] = [0, Number(data.month.slice(5)), data.month.slice(0, 4)]
  const left = (i: number) => (i === 0 ? 'left-0 min-w-10' : 'left-10 min-w-48')

  return (
    <div className="grid min-w-0 gap-3">
      <div className="flex flex-wrap items-end gap-2">
        <div className={lead ? 'basis-full' : 'mr-auto'}>
          <h2 className="m-0 text-lg font-semibold text-ink">{title ?? `Bảng chấm công tháng ${mm}/${yy}`}</h2>
        </div>
        {lead}
        {data.scope === 'all' && <>
          {data.teams.length > 1 && <Combobox
            aria-label="Team"
            placeholder="Tất cả Team"
            display={team ? (team === 'all' ? 'Tất cả Team' : team) : ''}
            wrapperClassName="w-40"
            value={team || 'all'}
            groups={[{
              label: 'Team',
              options: [
                { value: 'all', label: 'Tất cả Team' },
                ...data.teams.filter(t => t !== 'all').map(t => ({ value: t, label: t })),
              ],
            }]}
            onValueChange={val => setTeam(val === 'all' || !val ? '' : val)}
          />}
          <Select aria-label="Khối" value={block} onChange={e => setBlock(e.target.value)} className="w-36">
            <option value="">Tất cả khối</option>{data.blocks.map(b => <option key={b}>{b}</option>)}
          </Select>
        </>}
        {data.scope !== 'self' && <SearchField aria-label="Tìm nhân sự" placeholder="Tên hoặc mã" value={q} onChange={e => setQ(e.target.value)} wrapperClassName="w-48" />}
        <Button size="md" variant="ghost" onClick={() => setProfile(!profile)} aria-pressed={profile}>{profile ? 'Ẩn cột hồ sơ' : 'Cột hồ sơ'}</Button>
        {canEdit && <Button size="md" icon="archive" onClick={() => setLog(true)}>Nhật ký</Button>}
        {canEdit && <Button size="md" icon="download" onClick={() => setExporting(true)}>Xuất</Button>}
        {tail && <span className="ml-auto max-sm:ml-0">{tail}</span>}
      </div>

      <div className="max-h-[78vh] min-w-0 overflow-auto rounded-card border border-line bg-surface shadow-card" tabIndex={0} aria-label="Bảng chấm công, cuộn ngang để xem đủ ngày">
        <table className="border-separate border-spacing-0">
          <thead>
            <tr className="h-9">
              <th rowSpan={2} className={cx(hd, 'left-0 z-[4] min-w-10')}>STT</th>
              <th rowSpan={2} className={cx(hd, 'left-10 z-[4] min-w-48 text-left shadow-[1px_0_0_var(--color-line)]')}>Họ và tên</th>
              {profile && ['Vị trí', 'Team', 'Khối', 'Thị trường'].map(h => <th key={h} rowSpan={2} className={cx(hd, 'min-w-24')}>{h}</th>)}
              <th rowSpan={2} className={cx(hd, 'min-w-20')}>Thử việc/ Chính thức</th>
              {SUM.map(([k, l]) => <th key={k} rowSpan={2} className={cx(hd, 'w-16 min-w-16', k === 'total' && 'bg-primary/10 text-ink')}>{l}</th>)}
              {data.days.map(d => <th key={d.date} className={cx(hd, 'w-9 min-w-9', d.weekday === 0 && 'bg-line-2/60', d.holiday && 'bg-sky-50 text-sky-700')}>{Number(d.date.slice(8))}</th>)}
            </tr>
            <tr className="h-7">
              {data.days.map(d => <th key={d.date} className={cx(hd, 'top-9 font-medium text-ink-3', d.weekday === 0 && 'bg-line-2/60', d.holiday && 'bg-sky-50 text-sky-700')} title={d.holiday ?? undefined}>{WD[d.weekday]}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const t = sheetTotals(r, data.days, data.cutoff), probation = r.status === 'probation'
              const bg = probation ? 'bg-amber-50' : 'bg-surface'
              return (
                <tr key={r.id} className={cx('h-9', probation && 'italic')}>
                  <td className={cx(cell, bg, 'sticky z-[1] text-ink-3', left(0))}>{i + 1}</td>
                  <td className={cx(cell, bg, 'sticky z-[1] text-left shadow-[1px_0_0_var(--color-line)]', left(1))}>
                    <span className="block truncate text-[13px] font-medium text-ink not-italic">{r.name}</span>
                    <span className="block font-mono text-[10.5px] text-ink-3 not-italic">{r.code}</span>
                  </td>
                  {profile && [r.title, r.team, r.block, r.market].map((v, j) => <td key={j} className={cx(cell, bg, 'text-left text-ink-2')}>{v}</td>)}
                  <td className={cx(cell, bg, probation ? 'text-amber-800' : 'text-ink-2')}>{probation ? 'Thử việc' : 'Chính thức'}</td>
                  {SUM.map(([k]) => {
                    const shown = (k === 'late' || k === 'early' || k === 'np') ? (t[k] || '–') : num(t[k])
                    const tone = k === 'total' ? 'bg-primary/5 font-semibold text-ink' : (k === 'late' || k === 'early') && t[k] ? 'text-amber-700' : (k === 'off' || k === 'np' || k === 'off_np') && t[k] ? 'text-red-700' : 'text-ink-2'
                    if (k === 'total' || !canEdit || !onEditTotal) return <td key={k} className={cx(cell, bg, tone)}>{shown}</td>
                    const typed = r.totals_edit?.[k] != null, edited = typed && !r.totals_plain?.includes(k), auto = edited ? autoTotals(r, data.days, data.cutoff)[k] : 0
                    const save = () => {
                      if (!typing) return
                      const v = parseNum(typing.text)
                      if (Number.isNaN(v)) { toast('Nhập số từ 0 đến 31 (bước 0,5).', 'danger'); return }
                      setTyping(null)
                      if (v !== (r.totals_edit?.[k] ?? null)) onEditTotal?.(r.id, k, v)
                    }
                    return (
                      <td key={k} className={cx(cell, bg, tone, 'relative p-0')}>
                        {typing?.row === r.id && typing.key === k
                          ? <input autoFocus inputMode="decimal" aria-label={`${r.name}: ${SUM.find(x => x[0] === k)![1]}`} value={typing.text}
                              onChange={e => setTyping({ ...typing, text: e.target.value })} onBlur={() => setTyping(null)}
                              onKeyDown={e => { if (e.key === 'Enter') save(); if (e.key === 'Escape') setTyping(null) }}
                              className="h-9 w-full rounded-none! border-0! bg-primary/10 px-1 text-center text-[12.5px] tabular-nums text-ink outline-2! outline-primary! not-italic" />
                          : <button type="button" onClick={() => setTyping({ row: r.id, key: k, text: typed ? String(r.totals_edit![k]).replace('.', ',') : '' })}
                              title={edited ? `Đã sửa tay · ERP tính ${(k === 'late' || k === 'early' || k === 'np') ? auto : num(auto)} · Xoá trắng rồi Enter để về số ERP` : 'Bấm để sửa số'}
                              className="h-9 w-full cursor-text rounded-none! border-0 bg-transparent p-0 text-[12.5px] hover:bg-primary/5">{shown}</button>}
                        {edited && <span className="pointer-events-none absolute top-0.5 right-0.5 size-1.5 rounded-full bg-primary" />}
                      </td>
                    )
                  })}
                  {data.days.map(d => {
                    const c = r.cells[d.date], future = d.date > data.cutoff, sunday = d.weekday === 0, before = !!r.joined_on && d.date < r.joined_on
                    const mark = c?.mark ?? '', off = !mark && !!c?.away && !sunday && !before
                    const look = MARKS[mark]
                    return (
                      <td key={d.date} className={cx(cell, 'relative p-0', sunday || before ? 'bg-line-2/40' : off ? 'bg-red-50' : mark === '?' ? 'bg-red-100' : mark === 'KP' ? 'bg-red-200' : bg)}
                        onMouseEnter={c?.edited && c.note ? e => { const b = e.currentTarget.getBoundingClientRect(); setTip({ note: c.note!, x: b.left, y: b.bottom }) } : undefined} onMouseLeave={c?.edited && c.note ? () => setTip(null) : undefined}>
                        <button type="button" title={before ? 'Chưa nhận việc' : c?.credit ? markLabel(c) : undefined} disabled={sunday || before || (!canEdit && !c?.check_in && !c?.check_out)}
                          onClick={e => { const b = e.currentTarget.getBoundingClientRect(); setOpen({ row: r, day: d, x: b.left, y: b.bottom }) }}
                          className={cx('h-9 w-full cursor-pointer rounded-none! border-0 bg-transparent p-0 text-[12.5px] disabled:cursor-default', look?.tone, future && 'opacity-40')}
                          aria-label={`${r.name} ngày ${Number(d.date.slice(8))}: ${markLabel(c) ?? (off ? 'Nghỉ' : 'Trống')}`}>
                          {mark}
                        </button>
                        {c?.edited && <span className="absolute top-0.5 right-0.5 size-1.5 rounded-full bg-primary" title="HR đã sửa" />}
                      </td>
                    )
                  })}
                </tr>
              )
            })}
            {!rows.length && <tr><td colSpan={99} className="px-4 py-8 text-center text-sm text-ink-3">Không có nhân sự.</td></tr>}
          </tbody>
        </table>
      </div>

      <Legend />

      {log && <SheetLog month={data.month} onClose={() => setLog(false)} />}
      {exporting && <ExportDialog data={full ?? data} rows={rows} week={full ? data.days[0]?.date : undefined} onClose={() => setExporting(false)}
        team={team || (new Set(rows.map(r => r.team)).size === 1 ? rows[0].team : '')} />}
      {tip && !open && <div role="tooltip" className="pointer-events-none fixed z-50 max-w-64 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[12.5px] text-ink shadow-pop"
        style={{ left: Math.min(tip.x, window.innerWidth - 270), top: tip.y + 4 }}>{tip.note}</div>}
      {open && <CellEditor key={open.row.id + open.day.date} {...open} canEdit={canEdit} admin={!!data.can_edit_times} shift={data.can_edit_times && open.day.date <= data.today ? data.shift : undefined} onClose={() => { setOpen(null); setTip(null) }}
        onSave={(mark, note, times) => { onEdit?.(open.row.id, open.day.date, mark, note, times); setOpen(null) }} />}
    </div>
  )
}

function CellEditor({ row, day, x, y, canEdit, admin, shift, onClose, onSave }: {
  row: SheetRow; day: SheetDay; x: number; y: number; canEdit: boolean; admin?: boolean; shift?: Shift; onClose: () => void; onSave: (mark: string | null, note: string, times?: TimeEdit) => void
}) {
  const c = row.cells[day.date]
  const [picked, setMark] = useState<string | null>(null), [note, setNote] = useState(c?.note ?? '')
  // The Administrator sets Vào / Ra here; the mark follows the new times until one is picked by hand.
  const [tin, setTin] = useState(c?.check_in ?? ''), [tout, setTout] = useState(c?.check_out ?? '')
  const a = readTime(tin), b = readTime(tout), wrong = a === null || b === null ? 'Giờ chưa đúng, ví dụ 08:00' : a && b && a >= b ? 'Giờ ra phải sau giờ vào' : ''
  const retimed = !!shift && (a !== (c?.check_in ?? '') || b !== (c?.check_out ?? ''))
  const mark = picked ?? (retimed && !wrong ? markForTimes(a!, b!, row.status, shift!) : c?.mark ?? '')
  const machine = c?.punched ? c.punched : retimed ? { in: c?.check_in ?? null, out: c?.check_out ?? null } : null
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) onClose() }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('mousedown', away); document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc) }
  }, [onClose])
  const choices = Object.entries(MARKS).filter(([, m]) => m.who === 'all' || m.who === row.status)
  // Below the cell when it fits, otherwise moved up by its real height so "Lưu" is always on screen.
  const left = Math.min(x, window.innerWidth - 296), [top, setTop] = useState(y + 4)
  useLayoutEffect(() => {
    const place = () => setTop(Math.max(8, Math.min(y + 4, window.innerHeight - 8 - (box.current?.offsetHeight ?? 0))))
    place(); window.addEventListener('resize', place)
    const grown = new ResizeObserver(place); if (box.current) grown.observe(box.current) // it gets taller once the times change
    return () => { window.removeEventListener('resize', place); grown.disconnect() }
  }, [y])
  return (
    <div ref={box} role="dialog" aria-label={`Ngày ${day.date.slice(8)}/${day.date.slice(5, 7)} của ${row.name}`}
      className="fixed z-50 max-h-[calc(100dvh-16px)] w-72 overflow-y-auto rounded-card border border-line bg-surface p-3 shadow-pop" style={{ left, top }}>
      <div className="flex items-baseline justify-between gap-2">
        <b className="truncate text-sm text-ink">{row.name}</b>
        <span className="shrink-0 text-xs text-ink-3">{WD[day.weekday]}, {day.date.slice(8)}/{day.date.slice(5, 7)}</span>
      </div>
      <div className="mt-2 grid grid-cols-2 gap-2 rounded-xl bg-surface-2 px-3 py-2 text-center text-xs text-ink-3">
        {shift ? ([['Vào', tin, setTin, machine?.in], ['Ra', tout, setTout, machine?.out]] as const).map(([name, value, set, was]) => <label key={name}>{name}
            <input inputMode="numeric" autoComplete="off" placeholder="--:--" maxLength={5} aria-label={`Giờ ${name.toLowerCase()}`} aria-invalid={readTime(value) === null || undefined} value={value} onFocus={e => e.target.select()}
              onChange={e => set(e.target.value)} onBlur={() => { const t = readTime(value); if (t !== null) set(t) }}
              className={cx(control, 'mt-1 h-9 text-center text-sm font-semibold tabular-nums')} />
            {machine && <span className="mt-1 block min-h-4 text-[11px] tabular-nums">{(was ?? '') === (readTime(value) ?? value) ? '' : was ? <>Máy <s>{was}</s></> : 'Máy không có'}</span>}
          </label>)
          : <><div>Vào<b className="block text-sm text-ink tabular-nums">{c?.check_in ?? '--:--'}</b></div>
            <div>Ra<b className="block text-sm text-ink tabular-nums">{c?.check_out ?? '--:--'}</b></div></>}
        {shift && wrong && <p role="alert" className="col-span-2 m-0 text-danger">{wrong}</p>}
        {shift && c?.punched && <button type="button" onClick={() => onSave(null, '', null)} className="col-span-2 cursor-pointer border-0 bg-transparent p-0 text-xs font-medium text-primary hover:underline">Về giờ máy</button>}
      </div>
      {canEdit ? <>
        <div className="mt-3 grid grid-cols-4 gap-1.5">
          {[...choices, ['', { label: 'Để trống', tone: 'text-ink-3' }] as const].map(([k, m]) => (
            <button key={k || 'empty'} type="button" onClick={() => setMark(k)} title={m.label} aria-pressed={mark === k}
              className={cx('h-9 cursor-pointer rounded-lg! border p-0 text-center! text-[13px] font-mono', m.tone, mark === k ? 'border-primary bg-primary/10' : 'border-line bg-surface hover:bg-surface-2')}>
              {k || '—'}</button>
          ))}
        </div>
        <p className="m-0 mt-1.5 min-h-4 text-xs text-ink-2">{markLabel({ mark, credit: c?.credit }) ?? 'Để trống = nghỉ'}</p>
        {!admin && <label className="mt-2 grid gap-1 text-xs font-medium text-ink">Lý do sửa<textarea className={cx(control, 'h-auto min-h-16 py-1.5 text-[13px]')} placeholder="VD: quên chấm ra, đã xác nhận" maxLength={300} value={note} onChange={e => setNote(e.target.value)} /></label>}
        <div className="mt-3 flex justify-end gap-2">
          {c?.edited && !c.punched && <Button size="sm" variant="ghost" className="mr-auto" onClick={() => onSave(null, '')}>Theo tự động</Button>}
          <Button size="sm" variant="ghost" onClick={onClose}>Huỷ</Button>
          <Button size="sm" variant="primary" disabled={!!(shift && wrong) || (!retimed && mark === (c?.mark ?? '') && note === (c?.note ?? '')) || (!admin && note.trim().length < 3)}
            onClick={() => retimed ? onSave(picked, note.trim(), { in: a!, out: b! }) : onSave(mark, note.trim())}>Lưu</Button>
        </div>
      </> : <><p className="m-0 mt-2 text-sm text-ink-2">{markLabel({ mark, credit: c?.credit }) ?? 'Nghỉ'}</p>{c?.note && <p className="m-0 mt-1.5 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[12.5px] text-ink">{c.note}</p>}</>}
    </div>
  )
}

type LogItem = { id: number; at: string; by: string; person: string; code: string; kind: 'cell' | 'total' | 'time'; date?: string | null; field?: string | null; from: string | number | null; to: string | number | null; auto?: number | null; note?: string }
const FIELD = Object.fromEntries(SUM) as Record<string, string>
const show = (v: string | number | null | undefined, field?: string | null) => v == null || v === '' ? (field ? 'số ERP' : 'tự động') : typeof v === 'number' ? ((field === 'late' || field === 'early' || field === 'np') ? String(v) : num(v) === '–' ? '0' : num(v)) : v
/** "Nhật ký" of the month sheet: who changed which day mark or total, from what to what. HR / CEO / admin only (server checks). */
function SheetLog({ month, onClose }: { month: string; onClose: () => void }) {
  const [items, setItems] = useState<LogItem[] | null>(null), [error, setError] = useState(''), [q, setQ] = useState('')
  useEffect(() => { request<LogItem[]>(`/api/v1/attendance-clock/sheet/log/?month=${month}`).then(setItems).catch(e => setError(e.message)) }, [month])
  useEffect(() => { const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }; document.addEventListener('keydown', esc); return () => document.removeEventListener('keydown', esc) }, [onClose])
  const list = (items ?? []).filter(i => !q || key(`${i.person} ${i.code} ${i.by}`).includes(key(q)))
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-ink/20" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <aside role="dialog" aria-label="Nhật ký bảng công" className="flex h-full w-[min(440px,100vw)] flex-col border-l border-line bg-surface shadow-pop">
        <header className="flex items-center gap-2 border-b border-line px-4 py-3">
          <div className="mr-auto"><h3 className="m-0 text-base font-semibold text-ink">Nhật ký bảng công</h3><p className="m-0 text-xs text-ink-3">Tháng {Number(month.slice(5))}/{month.slice(0, 4)}</p></div>
          <Button size="sm" variant="ghost" icon="close" aria-label="Đóng" onClick={onClose} />
        </header>
        <div className="border-b border-line px-4 py-2"><SearchField aria-label="Tìm trong nhật ký" placeholder="Tìm tên" value={q} onChange={e => setQ(e.target.value)} /></div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {error ? <div className="p-4"><Notice>{error}</Notice></div> : !items ? <div className="grid gap-2 p-4">{[0, 1, 2].map(i => <Skeleton key={i} className="h-12" />)}</div>
            : !list.length ? <p className="p-6 text-center text-sm text-ink-3">Chưa có thay đổi nào.</p>
            : <LogList list={list} />}
        </div>
      </aside>
    </div>
  )
}

export type SheetPeriod = { from: string; to: string; label: string }
/** One period (a week of "Kỳ xem") of the month sheet, optionally one Team: same marks and totals, only those days.
 *  Công chuẩn is the period's working days (Mon–Sat, no holiday). */
export function periodSheet(data: SheetData, period?: SheetPeriod, team?: string): SheetData {
  const picked = team ? data.rows.filter(r => r.team === team) : data.rows
  if (!period) return { ...data, rows: picked, teams: team ? [team] : data.teams }
  const rows = picked.map(r => ({ ...r, totals_edit: undefined })) // month totals typed by HR do not belong to one week
  const days = data.days.filter(d => d.date >= period.from && d.date <= period.to)
  return {
    ...data, rows, days, teams: team ? [team] : data.teams,
    cutoff: data.cutoff < period.to ? data.cutoff : period.to,
    standard: days.filter(d => d.weekday !== 0 && !d.holiday).length,
  }
}

/** The grid wired to the server: GET attendance-clock/sheet/, HR saves one day with PUT sheet/cell/.
 *  With a period (a week of "Kỳ xem") it shows only those days, so nobody has to post a picture of the week. */
export function AttendanceSheetPanel({ month, reload = 0, period, bar = {} }: { month: string; reload?: number; period?: SheetPeriod; bar?: SheetBar }) {
  const [data, setData] = useState<SheetData | null>(null), [error, setError] = useState('')
  const load = useCallback(() => request<SheetData>(`/api/v1/attendance-clock/sheet/?month=${month}`).then(d => { setData(d); setError('') }).catch(e => setError(e.message)), [month])
  useEffect(() => { setData(null); void load() }, [load, reload])
  // The month and period controls live in the sheet's bar: keep them on screen while it loads or fails.
  const bare = (bar.lead || bar.tail) && <div className="flex flex-wrap items-end gap-2">{bar.lead}<span className="ml-auto" />{bar.tail}</div>
  if (error) return <div className="grid min-w-0 gap-3">{bare}<Notice>{error}</Notice></div>
  if (!data) return <div className="grid min-w-0 gap-3">{bare}<div className="grid gap-2" role="status" aria-label="Đang tải bảng công…">{[0, 1, 2, 3, 4].map(i => <Skeleton key={i} className="h-9 w-full" />)}</div></div>
  return <AttendanceSheet {...bar} data={period ? periodSheet(data, period) : data} full={period ? data : undefined} title={period ? `Bảng công ${period.label}` : undefined} canEdit={!!data.can_edit} onEdit={async (employee, date, mark, note, times) => {
    try {
      await request('/api/v1/attendance-clock/sheet/cell/', { method: 'PUT', body: JSON.stringify({ employee, date, mark, note, ...(times === undefined ? {} : { times }) }) })
      toast(mark === null && !times ? 'Đã trả về tự động' : 'Đã lưu'); await load()
    } catch (e) { toast((e as Error).message, 'danger') }
  }} onEditTotal={period ? undefined : async (employee, field, value) => {
    try {
      const auto = autoTotals(data.rows.find(r => r.id === employee)!, data.days, data.cutoff)[field]
      await request('/api/v1/attendance-clock/sheet/total/', { method: 'PUT', body: JSON.stringify({ employee, month, field, value, auto }) })
      toast(value === null ? 'Đã về số ERP' : 'Đã lưu'); await load()
    } catch (e) { toast((e as Error).message, 'danger') }
  }} />
}

const short = (name: string) => name.replace(/\s*\(.*\)$/, '').trim().split(/\s+/).pop() ?? name
const dayKey = (at: string) => at.slice(0, 10)
const dayLabel = (d: string, today: string) => d === today ? 'Hôm nay' : `${d.slice(8)}/${d.slice(5, 7)}`
const Chip = ({ from, to }: { from: string; to: string }) => <span className="shrink-0 whitespace-nowrap rounded-md bg-surface-2 px-1.5 py-0.5 text-[12px] tabular-nums ring-1 ring-line ring-inset">
  <span className="text-ink-3 line-through">{from || '–'}</span><span className="px-1 text-ink-3">→</span><b className="font-semibold text-ink">{to || '–'}</b></span>

/** The log as a short list (18/12/2026, user: "nhiều chữ, chả hiểu gì"): grouped by day, one line per change —
 *  time · who it is about · what changed; who did it in small grey under it. */
function LogList({ list }: { list: LogItem[] }) {
  const today = new Date().toLocaleDateString('sv')
  const days = [...new Set(list.map(i => dayKey(i.at)))]
  return <div>{days.map(d => <section key={d}>
    <h4 className="sticky top-0 z-[1] m-0 border-b border-line bg-surface-2 px-4 py-1 text-[11px] font-semibold text-ink-3 uppercase">{dayLabel(d, today)}</h4>
    <ol className="m-0 list-none p-0">{list.filter(i => dayKey(i.at) === d).map(i => {
      const time = <span className="w-10 shrink-0 text-[12px] tabular-nums text-ink-3">{i.at.slice(11, 16)}</span>
      const by = <span className="text-[11.5px] text-ink-3">{short(i.by)}</span>
      const what = i.kind === 'time' ? `Giờ ${i.date?.slice(8)}/${i.date?.slice(5, 7)}` : i.kind === 'cell' ? `${i.date?.slice(8)}/${i.date?.slice(5, 7)}` : FIELD[i.field ?? ''] ?? i.field
      return <li key={i.id} className="flex items-start gap-2 border-b border-line px-4 py-2" title={i.note || undefined}>{time}
        <div className="min-w-0 flex-1"><div className="truncate text-[13px] font-medium text-ink">{i.person}</div>
          <div className="flex items-center gap-1.5">{by}<span className="text-[11.5px] text-ink-3">· {what}</span></div></div>
        {i.kind === 'time' ? <Chip from={String(i.from ?? '')} to={String(i.to ?? 'giờ máy')} /> : <Chip from={show(i.from, i.field)} to={show(i.to, i.field)} />}</li>
    })}</ol>
  </section>)}</div>
}

/** Ký hiệu under the sheet, grouped so it reads in one glance (18/12/2026, user: "cho gọn"). */
const LEGEND: [string, [string, string][]][] = [
  ['Công', [['x', 'đủ'], ['x/2', 'nửa']]],
  ['Muộn · sớm', [['m s', 'có phép'], ['mk sk', 'không phép']]],
  ['Nghỉ', [['P', 'phép'], ['KP', 'không phép'], ['L', 'lễ']]],
  ['Thử việc', [['tv', ''], ['t3', '3 ngày đầu']]],
]
function Legend() {
  const pill = 'inline-flex items-center gap-2 rounded-full bg-surface-2 px-2.5 py-1 ring-1 ring-line ring-inset'
  const mark = (m: string) => <b key={m} className={cx('font-mono text-[12px]', MARKS[m].tone)}>{m}</b>
  return <div className="flex flex-wrap items-center gap-1.5 text-[12px] text-ink-2" aria-label="Ký hiệu">
    {LEGEND.map(([group, items]) => <span key={group} className={pill}>
      <span className="text-[11px] font-medium text-ink-3">{group}</span>
      {items.map(([ms, label]) => <span key={ms} className="inline-flex items-center gap-1">{ms.split(' ').map(mark)}{label && <span>{label}</span>}</span>)}
    </span>)}
    <span className={pill}>{mark('?')}<span>quên chấm</span></span>
    <span className={pill}><span className="inline-block size-2.5 rounded-sm bg-red-50 ring-1 ring-red-200" /><span>ngày nghỉ</span>
      <span className="inline-block size-1.5 rounded-full bg-primary" /><span>HR đã sửa</span></span>
  </div>
}
