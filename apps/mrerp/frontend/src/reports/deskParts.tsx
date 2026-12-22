import { useState, type KeyboardEvent } from 'react'
import { AppIcon } from '../components/AppIcon'
import { fileIcon, formatFileSize, parseDate } from '../taskboard/shared'
import { cx } from '../ui/tw'
import type { ReportFile } from './api'
import type { DeskState, DeskTask } from './deskApi'
import { today } from './period'

const STATE: Record<DeskState, [string, string]> = {
  due: ['Chưa gửi', 'bg-warning-transparent text-warning'], missing: ['Thiếu', 'bg-danger-transparent text-danger'], sent: ['Đã gửi', 'bg-success-transparent text-success'],
  late: ['Gửi muộn', 'bg-warning-transparent text-warning'], off: ['Nghỉ', 'bg-surface-2 text-ink-3'], none: ['Chưa tính', 'bg-surface-2 text-ink-3'],
}
export const stateText = (s: DeskState) => STATE[s][0]
/** `due`: nothing is owed yet while the deadline is on a later day. */
/** Set by Báo cáo from the server: day / week / month are owed by nobody, so an unsent one carries no label. */
export const optional = { on: false }
export function Chip({ state, due }: { state: DeskState; due?: string }) {
  if (state === 'none' && optional.on) return null
  const early = state === 'due' && !!due && due.slice(0, 10) > today()
  return <span className={cx('shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap', early ? 'bg-surface-2 text-ink-2' : STATE[state][1])}>{early ? 'Chưa tới hạn' : STATE[state][0]}</span>
}
export const DOT: Record<DeskState, string> = { due: 'bg-warning', missing: 'bg-danger', sent: 'bg-success', late: 'bg-warning', off: 'bg-line-2', none: 'bg-line-2' }

/** Finished by its worker: one waiting for approval counts, the rest is up to who approves. */
export const taskDone = (t: Pick<DeskTask, 'status'>) => t.status === 'done' || t.status === 'review'

const two = (n: number) => String(n).padStart(2, '0')
const DAYS = ['Chủ nhật', 'thứ Hai', 'thứ Ba', 'thứ Tư', 'thứ Năm', 'thứ Sáu', 'thứ Bảy']
/** "17:30" today, "17:30 thứ Bảy" in the coming days, else "17:30 31/12". */
export function clock(at: string) {
  const d = parseDate(at), hm = `${two(d.getHours())}:${two(d.getMinutes())}`
  const days = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() - parseDate(today()).getTime()) / 86400000)
  return days === 0 ? hm : days > 0 && days < 6 ? `${hm} ${DAYS[d.getDay()]}` : `${hm} ${two(d.getDate())}/${two(d.getMonth() + 1)}`
}

/** A deadline is worth a word only when it is past or is not the end of this period. */
export function dueText(t: DeskTask, end: string) {
  const due = t.due_date?.slice(0, 10)
  if (!due) return null
  const late = Math.round((parseDate(today()).getTime() - parseDate(due).getTime()) / 86400000)
  if (late > 0) return { text: `Trễ ${late} ngày`, late: true }
  return due === end ? null : { text: `Hạn ${due.slice(8)}/${due.slice(5, 7)}`, late: false }
}

export const FileChips = ({ files }: { files: ReportFile[] }) => <div className="flex flex-wrap gap-2">
  {files.map((x) => <a key={x.uuid} href={x.download_url} download={x.original_name} className="inline-flex max-w-full items-center gap-2 rounded-lg border border-line bg-surface-2 px-2.5 py-1.5 text-[13px] text-ink hover:border-line-2">
    <span aria-hidden="true">{fileIcon(x.content_type)}</span><span className="truncate">{x.original_name}</span><span className="shrink-0 text-xs text-ink-3">{formatFileSize(x.size)}</span></a>)}
</div>

/** Always open, so a list with nothing in it still shows where the work goes. */
export function AddRow({ label, onAdd, ring }: { label: string; onAdd: (text: string) => Promise<void>; ring?: boolean }) {
  const [text, setText] = useState('')
  const go = () => { const v = text.trim(); if (v) { setText(''); void onAdd(v) } }
  return <label className="flex cursor-text items-center gap-3 border-t border-line px-4 py-1.5 focus-within:bg-surface-2">
    <span className={cx('grid size-5 shrink-0 place-items-center', ring ? 'rounded-full border-[1.5px] border-dashed border-ink-3' : 'text-ink-3')} aria-hidden="true">{!ring && <AppIcon name="plus" size={15}/>}</span>
    <input value={text} maxLength={300} aria-label={label} placeholder={label} enterKeyHint="done" onChange={(e) => setText(e.target.value)}
      onKeyDown={(e: KeyboardEvent) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); go() } }}
      className="h-9! min-w-0 flex-1 border-0! bg-transparent! p-0! text-sm text-ink shadow-none! outline-none! placeholder:text-ink-3"/>
    {text.trim() && <button type="button" onClick={go} className="h-7 shrink-0 cursor-pointer rounded-lg px-2.5 text-[13px] font-medium text-primary hover:bg-primary-transparent">Thêm</button>}
  </label>
}
