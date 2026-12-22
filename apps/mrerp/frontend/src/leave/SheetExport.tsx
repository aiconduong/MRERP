// Bảng công "Xuất" (18/12/2026, user approved the mockup): a PNG picture of a week or the month, or the month as Excel.
// HR / CEO / admin only (the button shows with can_edit). Built in the browser from the sheet already on screen, so it
// exports exactly the people of the current Team / khối / search filter.
import { useEffect, useMemo, useRef, useState } from 'react'
import { RewardDialog } from '../rewards/RewardDialog'
import { AppIcon } from '../components/AppIcon'
import { Button, Segmented, Select, toast } from '../ui/kit'
import { fieldLabel, hint } from './ui'
import { MARKS, type SheetDay, type SheetRow } from './sheetTotals'
import { COLS, WD, drawSheet, monthWeeks, spanTotals } from './sheetImage'
import { xlsx, type XCell, type XStyle } from './xlsx'

type Sheet = { month: string; days: SheetDay[]; rows: SheetRow[]; cutoff: string; today: string }
const mmyy = (month: string) => `${Number(month.slice(5))}/${month.slice(0, 4)}`
const stampNow = () => `Xuất ${new Date().toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' })} · MRE ERP`
const save = (blob: Blob, name: string) => {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
}

/** The month as one Excel sheet: title, who, then STT · Mã · Họ tên · Team · days · totals, header frozen. */
export function sheetWorkbook(s: Sheet, rows: SheetRow[], who: string): Blob {
  const head: XCell[] = ['STT', 'Mã', 'Họ và tên', 'Team', ...s.days.map(d => `${Number(d.date.slice(8))}\n${WD[d.weekday]}`), ...COLS.map(([, l]) => l)].map(v => ({ v: v as string, s: 1 as XStyle }))
  const body = rows.map((r, i): XCell[] => {
    const t = spanTotals(r, s.days, s.days.length, s.cutoff, s.today)
    return [{ v: i + 1, s: 2 }, r.code, r.name, r.team,
      ...s.days.map((d): XCell => {
        const m = r.cells[d.date]?.mark ?? ''
        const st: XStyle = m === 'KP' ? 4 : m === '?' ? 5 : d.weekday === 0 ? 7 : 2
        return m || st === 7 ? { v: m, s: st } : null
      }),
      ...COLS.map(([k]): XCell => t[k] ? { v: Math.round(t[k] * 10) / 10, s: k === 'total' ? 6 : 2 } : { v: '', s: 2 })]
  })
  const legend = ['x', 'x/2', 'm', 'mk', 's', 'sk', 'P', 'KP', 'L', 'tv', 't3', '?'].map(m => `${m} ${MARKS[m].label}`).join(' · ')
  return xlsx({
    name: `Bảng công ${s.month.slice(5)}-${s.month.slice(0, 4)}`,
    rows: [[{ v: `Bảng chấm công tháng ${mmyy(s.month)}`, s: 3 }], [who], head, ...body, [], [legend], [stampNow()]],
    widths: [5, 9, 24, 14, ...s.days.map(() => 4.6), ...COLS.map(() => 8)],
    freeze: { row: 3, col: 3 }, heights: { 2: 32 },
  })
}

export function ExportDialog({ data, rows, team, week, onClose }: { data: Sheet; rows: SheetRow[]; team: string; week?: string; onClose: () => void }) {
  const weeks = useMemo(() => monthWeeks(data.days), [data.days])
  const start = weeks.find(w => w.days.some(d => d.date === (week ?? data.today)))?.key ?? weeks[0]?.key ?? ''
  const [kind, setKind] = useState<'png' | 'xlsx'>('png'), [span, setSpan] = useState<'week' | 'month'>('week'), [pick, setPick] = useState(start)
  // the people on screen, with their whole month (a week view hands over trimmed rows)
  const people = useMemo(() => { const byId = new Map(data.rows.map(r => [r.id, r])); return rows.map(r => byId.get(r.id) ?? r) }, [data.rows, rows])
  const w = weeks.find(x => x.key === pick) ?? weeks[0]
  const weekly = kind === 'png' && span === 'week' && !!w
  const days = weekly ? w.days : data.days
  const title = `Bảng chấm công ${weekly ? w.label : `tháng ${mmyy(data.month)}`}`
  const who = `${people.length} người · ${team || 'Tất cả Team'}`
  const canvas = useMemo(() => kind === 'png' && people.length ? drawSheet({ title, subtitle: who, days, rows: people, cutoff: data.cutoff, today: data.today, stamp: stampNow() }, data.days.length) : null,
    [kind, title, who, days, people, data.cutoff, data.today, data.days.length])
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = box.current; if (!el) return
    el.replaceChildren(); if (!canvas) return
    const img = new Image(); img.src = canvas.toDataURL('image/png'); img.alt = 'Ảnh sẽ tải về'; img.className = 'block h-auto w-full'
    el.appendChild(img)
  }, [canvas])
  const yy = data.month.slice(0, 4), mm = data.month.slice(5)
  const file = kind === 'png' ? `bang-cong-${weekly ? `tuan-${days[0].date.slice(8)}-${days[days.length - 1].date.slice(8)}-` : ''}${mm}-${yy}.png` : `bang-cong-${mm}-${yy}.xlsx`
  function download() {
    if (kind === 'png') { canvas?.toBlob(b => { if (b) save(b, file) }, 'image/png') }
    else save(sheetWorkbook(data, people, who), file)
    toast(`Đã tải ${file}`); onClose()
  }
  return <RewardDialog title="Xuất bảng công" onClose={onClose}>
    <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
      <div className={fieldLabel}>Định dạng<Segmented label="Định dạng" value={kind} onChange={setKind} options={[['png', 'Ảnh PNG'], ['xlsx', 'Excel']] as const} /></div>
      {kind === 'png'
        ? <div className={fieldLabel}>Kỳ<Segmented label="Kỳ" value={span} onChange={setSpan} options={[['week', 'Tuần'], ['month', 'Tháng']] as const} /></div>
        : <div className={fieldLabel}>Kỳ<span className="inline-flex h-9 items-center text-sm text-ink">Cả tháng {mmyy(data.month)}</span></div>}
      {weekly && <label className={fieldLabel}>Tuần
        <Select aria-label="Tuần" value={pick} onChange={e => setPick(e.target.value)} className="w-52">{weeks.map(x => <option key={x.key} value={x.key}>{x.label}</option>)}</Select></label>}
    </div>
    <p className={`${hint} m-0`}>{who} · theo bộ lọc đang xem</p>
    {kind === 'png'
      ? <div ref={box} className="max-h-[46vh] overflow-auto rounded-card border border-line bg-surface-2 p-2" aria-label="Xem trước ảnh" />
      : <div className="grid gap-1 rounded-card border border-line bg-surface-2 px-4 py-3 text-[13px] text-ink-2">
        <span className="flex items-center gap-2 font-medium text-ink"><AppIcon name="documents" size={16} />{file}</span>
        <span>Mã · Họ tên · Team · ngày 1–{data.days.length} · cột tổng</span>
      </div>}
    <div className="flex justify-end gap-2"><Button size="md" variant="ghost" onClick={onClose}>Huỷ</Button>
      <Button size="md" variant="primary" icon="download" disabled={!people.length} onClick={download}>Tải {kind === 'png' ? 'ảnh' : 'Excel'}</Button></div>
  </RewardDialog>
}
