import { useEffect, useRef, useState } from 'react'
import { Select } from '../ui/kit'
import type { CRMContext } from './crm-api'
import { teamChoices } from './team-units'

export function ReportPeriod({ month, onChange, min, max }: { month: string; onChange: (month: string) => void; min?: string; max?: string }) {
  const [open, setOpen] = useState(false), [year, setYear] = useState(Number(month.slice(0, 4)) || new Date().getFullYear())
  const root = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    const outside = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false) }
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); trigger.current?.focus() } }
    document.addEventListener('pointerdown', outside); document.addEventListener('keydown', escape, true)
    root.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus()
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape, true) }
  }, [open])
  return <div className="report-period" ref={root}>
    <button type="button" ref={trigger} aria-haspopup="dialog" aria-expanded={open} aria-label={`Kỳ báo cáo: ${month || 'Chọn tháng'}`} onClick={() => { setYear(Number(month.slice(0, 4)) || new Date().getFullYear()); setOpen(v => !v) }}>{month ? `Tháng ${Number(month.slice(5))}, ${month.slice(0, 4)}` : 'Kỳ báo cáo'}<Chevron/></button>
    {open && <div className="report-period-picker" role="dialog" aria-label="Chọn kỳ báo cáo"><div className="report-period-year"><button type="button" aria-label="Năm trước" disabled={!!min && year <= Number(min.slice(0, 4))} onClick={() => setYear(y => y - 1)}><Chevron left/></button><strong>{year}</strong><button type="button" aria-label="Năm sau" disabled={!!max && year >= Number(max.slice(0, 4))} onClick={() => setYear(y => y + 1)}><Chevron right/></button></div><div className="report-period-months">{Array.from({ length: 12 }, (_, i) => { const value = `${year}-${String(i + 1).padStart(2, '0')}`; return <button type="button" key={value} aria-label={`Tháng ${i + 1} năm ${year}`} disabled={!!min && value < min || !!max && value > max} aria-pressed={value === month} onClick={() => { onChange(value); setOpen(false); trigger.current?.focus() }}>Tháng {i + 1}</button> })}</div><small>Chọn tháng để xem ngay</small></div>}
  </div>
}

export function ReportTeam({ context, team, onChange }: { context: CRMContext; team: string; onChange: (team: string) => void }) {
  return <Select wrapperClassName="min-w-[96px] max-[700px]:min-w-[75px]" className="report-quick-team shadow-none!" aria-label="Team" title="Chuyển Team" value={team} onChange={e => onChange(e.target.value)}><option value="">Chọn Team</option>{teamChoices(context).map(c => <option key={c.value} value={c.value}>{c.label}</option>)}</Select>
}

export function ReportFocus({ focused, onClick }: { focused: boolean; onClick: () => void }) {
  return <button type="button" className="report-focus-toggle" aria-label={focused ? 'Thoát toàn màn hình' : 'Toàn màn hình'} title={focused ? 'Thoát toàn màn hình (Esc)' : 'Toàn màn hình'} aria-pressed={focused} onClick={onClick}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d={focused ? 'M4 9h5V4m11 5h-5V4M4 15h5v5m11-5h-5v5' : 'M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5'}/></svg></button>
}

export function Chevron({ left, right }: { left?: boolean; right?: boolean }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d={left ? 'm15 5-7 7 7 7' : right ? 'm9 5 7 7-7 7' : 'm6 9 6 6 6-6'}/></svg>
}
