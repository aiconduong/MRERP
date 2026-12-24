// The steps of a piece of work, as in a task and in the form that makes one: Bước 1, Bước 2...; each one is ticked when done and the progress follows by itself (ADR-0185).
import { useState } from 'react'
import { AppIcon } from '../components/AppIcon'
import { Tick } from '../reports/TaskList'
import { cx } from '../ui/tw'

export type TodoStep = { id: string; title: string; done: boolean }
/** One step at a time (added, renamed, ticked, taken out): two people on the same list never undo each other. */
export type StepChange = { id: string; title?: string; done?: boolean; remove?: true }
export const MAX_STEPS = 50

const FIELD = 'border-0! bg-transparent! p-0! shadow-none! outline-none! placeholder:text-ink-3'

/** Every step weighs the same: 1 of 4 is 25%. Nothing is stored, so it can never disagree with the ticks. */
export function progressOf(steps: TodoStep[] | null | undefined): { done: number; total: number; percent: number } | null {
  if (!steps?.length) return null
  const done = steps.filter((s) => s.done).length
  return { done, total: steps.length, percent: Math.round((done / steps.length) * 100) }
}

/** The steps as they will be once the change is saved. */
export function withStep(steps: TodoStep[], s: StepChange): TodoStep[] {
  if (s.remove) return steps.filter((x) => x.id !== s.id)
  const { remove: _remove, ...with_ } = s
  return steps.some((x) => x.id === s.id) ? steps.map((x) => x.id === s.id ? { ...x, ...with_ } : x) : [...steps, { title: '', done: false, ...with_ }]
}

/** Nothing for work without steps. */
export function StepProgress({ steps, compact = false, className }: { steps?: TodoStep[] | null; compact?: boolean; className?: string }) {
  const p = progressOf(steps)
  if (!p) return null
  const full = p.done === p.total
  return <div className={cx('flex items-center gap-2 tabular-nums', className)}>
    <div role="progressbar" aria-label="Tiến độ" aria-valuemin={0} aria-valuemax={100} aria-valuenow={p.percent} aria-valuetext={`${p.percent}%, ${p.done}/${p.total} bước`}
      className={cx('min-w-0 flex-1 overflow-hidden rounded-full bg-surface-2', compact ? 'h-1.5' : 'h-2')}>
      <div className={cx('h-full rounded-full transition-[width] duration-300 motion-reduce:transition-none', full ? 'bg-success' : 'bg-primary')} style={{ width: `${p.percent}%` }}/>
    </div>
    <span className={cx('shrink-0 font-semibold', compact ? 'text-xs' : 'text-sm', full ? 'text-success' : 'text-ink')}>{p.percent}%</span>
    {!compact && <span className="shrink-0 text-xs text-ink-3">{p.done}/{p.total} bước</span>}
  </div>
}

export function Steps({ steps, edit, tick, onSave, className = 'pr-2 pl-4' }: { steps: TodoStep[]; edit: boolean; tick: boolean; onSave: (step: StepChange) => void; className?: string }) {
  const [text, setText] = useState('')
  const add = () => { const v = text.trim(); if (v) { setText(''); onSave({ id: crypto.randomUUID(), title: v }) } }
  const next = `Thêm bước ${steps.length + 1}`
  const share = Math.round(100 / (steps.length || 1)) // what one step is worth
  return <div role="group" aria-label="Các bước" className="pb-1">
    {steps.map((s, i) => <div key={s.id} className={cx('group flex items-center gap-2.5 rounded-md py-0.5 hover:bg-surface-2', className)}>
      <Tick done={s.done} text={`Bước ${i + 1}: ${s.title}`} onClick={tick ? () => onSave({ id: s.id, done: !s.done }) : undefined}/>
      <span className="w-12 shrink-0 text-xs text-ink-3 tabular-nums">Bước {i + 1}</span>
      {edit ? <input key={s.title} aria-label={`Sửa bước ${i + 1}`} defaultValue={s.title} maxLength={300} onBlur={(e) => { const v = e.target.value.trim(); if (!v) e.target.value = s.title; else if (v !== s.title) onSave({ id: s.id, title: v }) }}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); e.currentTarget.blur() } }} className={cx(FIELD, 'h-9! min-w-0 flex-1 text-sm', s.done ? 'text-ink-3! line-through' : 'text-ink')}/>
        : <span className={cx('min-w-0 flex-1 py-2 text-sm break-words', s.done ? 'text-ink-3 line-through' : 'text-ink')}>{s.title}</span>}
      <span title={`Bước này chiếm ${share}%`} className={cx('shrink-0 text-xs font-semibold tabular-nums', s.done ? 'text-primary' : 'text-ink-3')}>{share}%</span>
      {edit && <button type="button" aria-label={`Xóa bước ${i + 1}`} onClick={() => onSave({ id: s.id, remove: true })} className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-full text-ink-3 hover:bg-surface hover:text-ink sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100"><AppIcon name="close" size={14}/></button>}
    </div>)}
    {edit && steps.length < MAX_STEPS && <label className={cx('flex cursor-text items-center gap-2.5 py-0.5', className)}><span className="grid size-5 shrink-0 place-items-center text-primary" aria-hidden="true"><AppIcon name="plus" size={16}/></span>
      <input value={text} maxLength={300} aria-label={next} placeholder={next} enterKeyHint="done" onChange={(e) => setText(e.target.value)} onBlur={add}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); add() } }} className={cx(FIELD, 'h-9! min-w-0 flex-1 text-sm text-ink placeholder:text-primary!')}/></label>}
  </div>
}
