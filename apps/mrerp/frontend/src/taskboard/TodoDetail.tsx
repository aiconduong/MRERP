// One To do opened beside the list, after Microsoft To Do: its steps, reminder, due day, repeat, files and note.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { AppIcon } from '../components/AppIcon'
import { step, today } from '../reports/period'
import { RepeatOptions, Tick, repeatLabel } from '../reports/TaskList'
import type { IconName } from '../ui/kit'
import { cx } from '../ui/tw'
import { INP, parseDate } from './shared'
import { dayName, daysLate, hm, localDay, type StepChange, type Todo, type TodoPatch, type TodoStep } from './todoApi'

type Open = 'remind' | 'due' | 'repeat' | null
const REMIND_AT = '08:30'
const monday = () => { const now = today(), d = parseDate(now).getDay(); return step('day', now, ((8 - d) % 7) || 7) }
/** Inside a sentence: "Hạn hôm nay", "Hạn thứ hai, 21/12". */
const on = (date: string) => dayName(date).toLowerCase()
const moment = (at: string) => `${hm(at)} ${on(localDay(at))}`
const size = (n: number) => n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`
const FIELD = 'border-0! bg-transparent! p-0! shadow-none! outline-none! placeholder:text-ink-3'

export function Star({ on, text, onClick }: { on: boolean; text: string; onClick?: () => void }) {
  if (!onClick) return on ? <span role="img" aria-label="Quan trọng" className="grid size-8 shrink-0 place-items-center text-primary [&_path]:fill-current"><AppIcon name="star" size={16}/></span> : null
  return <button type="button" aria-pressed={on} aria-label={`Quan trọng: ${text}`} title="Quan trọng" onClick={onClick}
    className={cx('grid size-8 shrink-0 cursor-pointer place-items-center rounded-full hover:text-primary', on ? 'text-primary [&_path]:fill-current' : 'text-ink-3')}><AppIcon name="star" size={16}/></button>
}

export function TodoDetail({ t, me, owner, onClose, onSave, onRepeat, onFiles, onRemoveFile, onRemove }: {
  t: Todo; me: string; owner: string; onClose: () => void; onSave: (body: TodoPatch) => void; onRepeat: (r: Todo['repeat']) => void
  onFiles: (files: File[]) => void; onRemoveFile: (id: string) => void; onRemove: () => void
}) {
  // The worker ticks, stars and is reminded; who wrote it decides what it is and when; both add steps, files and notes.
  const worker = owner === me, writer = t.created_by === me, decide = writer && !t.done, work = worker || writer
  const [open, setOpen] = useState<Open>(null)
  const now = today(), due = t.due_date?.slice(0, 10) ?? null, late = t.done ? 0 : daysLate(t)
  const set = (body: TodoPatch) => { onSave(body); setOpen(null) }
  const toggle = (x: Open) => setOpen(open === x ? null : x)
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('[role=alertdialog],[aria-modal=true]')) onClose() }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [onClose])
  const remind = (date: string, time = REMIND_AT) => set({ remind_at: `${date}T${time}:00+07:00` })
  const before16 = new Date() < new Date(`${now}T16:00:00+07:00`)

  return <>
    <button type="button" aria-label="Đóng chi tiết" tabIndex={-1} onClick={onClose} className="fixed inset-0 z-40 cursor-default bg-black/30 max-sm:hidden xl:hidden"/>
    <aside aria-label={`Chi tiết ${t.title}`} className="flex min-w-0 flex-col bg-surface max-xl:fixed max-xl:inset-y-0 max-xl:right-0 max-xl:z-50 max-xl:w-full max-xl:max-w-[420px] max-xl:shadow-lg max-sm:max-w-none xl:sticky xl:top-20 xl:max-h-[calc(100vh-200px)]">
      <div className="flex shrink-0 items-center justify-between border-b border-line py-1.5 pr-2 pl-4 xl:hidden"><b className="text-sm font-semibold text-ink">Chi tiết</b>
        <button type="button" aria-label="Đóng" onClick={onClose} className="grid size-9 cursor-pointer place-items-center rounded-lg text-ink-2 hover:bg-surface-2"><AppIcon name="close" size={18}/></button></div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className="flex items-start gap-3 px-4 pt-3.5 pb-2">
          <span className="pt-1"><Tick done={t.done} text={`Hoàn thành ${t.title}`} onClick={worker ? () => onSave({ done: !t.done }) : undefined}/></span>
          {decide ? <Title key={t.id + t.title} value={t.title} onSave={(title) => onSave({ title })}/>
            : <h3 className={cx('min-w-0 flex-1 py-0.5 text-[17px] leading-6 font-semibold break-words', t.done ? 'text-ink-3 line-through' : 'text-ink')}>{t.title}</h3>}
          <Star on={t.important} text={t.title} onClick={worker ? () => onSave({ important: !t.important }) : undefined}/>
        </div>

        {(work || t.steps.length > 0) && <Steps steps={t.steps} edit={work} tick={worker} onSave={(step) => onSave({ step })}/>}

        <div className="mt-2 divide-y divide-line border-y border-line empty:hidden">
          {((worker && !t.done) || t.remind_at) && <Row icon="bell" on={!!t.remind_at} text={t.remind_at ? `${new Date(t.remind_at) > new Date() ? 'Nhắc' : 'Đã nhắc'} lúc ${moment(t.remind_at)}` : 'Nhắc tôi'} open={open === 'remind'} onOpen={worker && !t.done ? () => toggle('remind') : undefined} onClear={worker && t.remind_at ? () => set({ remind_at: null }) : undefined} clear="Bỏ nhắc">
            {before16 && <Choice text="Chiều nay" hint="16:00" onClick={() => remind(now, '16:00')}/>}
            <Choice text="Sáng mai" hint={REMIND_AT} onClick={() => remind(step('day', now, 1))}/>
            {monday() !== step('day', now, 1) && <Choice text="Thứ hai tới" hint={REMIND_AT} onClick={() => remind(monday())}/>}
            <Pick label="Chọn ngày giờ nhắc" type="datetime-local" value={t.remind_at ? `${localDay(t.remind_at)}T${hm(t.remind_at)}` : ''} onPick={(v) => remind(v.slice(0, 10), v.slice(11, 16))}/>
          </Row>}
          {(decide || due) && <Row icon="calendar" on={!!due} danger={late > 0} text={due ? late > 0 ? `Hạn ${on(due)} · trễ ${late} ngày` : `Hạn ${on(due)}` : 'Thêm hạn'} open={open === 'due'} onOpen={decide ? () => toggle('due') : undefined} onClear={decide && due ? () => set({ due_date: null }) : undefined} clear="Bỏ hạn">
            <Choice text="Hôm nay" onClick={() => set({ due_date: now })}/><Choice text="Ngày mai" onClick={() => set({ due_date: step('day', now, 1) })}/>
            {monday() !== step('day', now, 1) && <Choice text="Thứ hai tới" onClick={() => set({ due_date: monday() })}/>}
            <Pick label="Chọn ngày" type="date" value={due ?? ''} onPick={(v) => set({ due_date: v })}/>
          </Row>}
          {(decide || t.repeat) && <Row icon="repeat" on={!!t.repeat} text={t.repeat ? `Lặp lại: ${repeatLabel(t.repeat)}` : 'Lặp lại'} open={open === 'repeat'} onOpen={decide ? () => toggle('repeat') : undefined} onClear={decide && t.repeat ? () => { onRepeat(null); setOpen(null) } : undefined} clear="Bỏ lặp lại">
            <RepeatOptions start={(t.repeat?.since ?? due ?? now).slice(0, 10)} value={t.repeat} onChange={onRepeat} onDone={() => setOpen(null)}/>
          </Row>}
        </div>

        {(work || t.files.length > 0) && <div className="border-b border-line">
          {t.files.map((f) => <div key={f.id} className="flex items-center gap-3 py-2 pr-2 pl-4">
            <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-surface-2 text-ink-3"><AppIcon name="documents" size={16}/></span>
            <a href={f.url} target="_blank" rel="noreferrer" className="min-w-0 flex-1"><b className="block truncate text-[13px] font-medium text-ink hover:underline">{f.original_name}</b><span className="text-xs text-ink-3">{size(f.file_size)}</span></a>
            {work && <button type="button" aria-label={`Xóa tệp ${f.original_name}`} onClick={() => onRemoveFile(f.id)} className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-full text-ink-3 hover:bg-surface-2 hover:text-ink"><AppIcon name="close" size={14}/></button>}
          </div>)}
          {work && <label className="flex cursor-pointer items-center gap-3 px-4 py-3 text-sm text-ink-2 hover:bg-surface-2"><span className="grid size-5 place-items-center text-ink-3"><AppIcon name="paperclip" size={16}/></span>Thêm tệp
            <input type="file" multiple aria-label="Chọn tệp" className="sr-only" onChange={(e) => { const files = [...(e.target.files ?? [])]; e.target.value = ''; if (files.length) onFiles(files) }}/></label>}
        </div>}

        {work ? <Note value={t.note} onSave={(note) => onSave({ note })}/> : t.note && <p className="px-4 py-3 text-sm whitespace-pre-wrap text-ink">{t.note}</p>}
      </div>
      <footer className="flex shrink-0 items-center gap-2 border-t border-line py-1.5 pr-2 pl-4">
        <p className="min-w-0 flex-1 text-xs text-ink-3 tabular-nums">{t.done && t.done_at ? `Hoàn thành ${moment(t.done_at)}` : `${writer ? 'Tạo' : `${t.creator_name} tạo`} ${moment(t.created_at)}`}</p>
        {writer && <button type="button" aria-label="Xóa việc" title="Xóa việc" onClick={onRemove} className="grid size-9 cursor-pointer place-items-center rounded-lg text-ink-3 hover:bg-danger-transparent hover:text-danger"><AppIcon name="trash" size={16}/></button>}
        <button type="button" aria-label="Thu lại" title="Thu lại" onClick={onClose} className="grid size-9 cursor-pointer place-items-center rounded-lg text-ink-3 hover:bg-surface-2 hover:text-ink max-xl:hidden"><AppIcon name="chevronRight" size={16}/></button>
      </footer>
    </aside>
  </>
}

function Row({ icon, text, on, danger, open, onOpen, onClear, clear, children }: { icon: IconName; text: string; on: boolean; danger?: boolean; open: boolean; onOpen?: () => void; onClear?: () => void; clear: string; children: ReactNode }) {
  const tone = danger ? 'text-danger' : on ? 'text-primary' : 'text-ink-2'
  const label = <><span className={cx('grid size-5 shrink-0 place-items-center', !on && 'text-ink-3')}><AppIcon name={icon} size={16}/></span><span className="min-w-0 flex-1 text-left">{text}</span></>
  return <div>
    <div className={cx('flex items-center', onOpen && 'hover:bg-surface-2')}>
      {onOpen ? <button type="button" aria-expanded={open} onClick={onOpen} className={cx('flex min-w-0 flex-1 cursor-pointer items-center gap-3 py-3 pl-4 text-sm', tone)}>{label}</button> : <div className={cx('flex min-w-0 flex-1 items-center gap-3 py-3 pl-4 text-sm', tone)}>{label}</div>}
      {onClear ? <button type="button" aria-label={clear} title={clear} onClick={onClear} className="mr-2 grid size-8 shrink-0 cursor-pointer place-items-center rounded-full text-ink-3 hover:bg-surface hover:text-ink"><AppIcon name="close" size={14}/></button> : <span className="w-4"/>}
    </div>
    {open && <div className="grid gap-0.5 bg-surface-2 p-1.5 pl-10">{children}</div>}
  </div>
}

const Choice = ({ text, hint, onClick }: { text: string; hint?: string; onClick: () => void }) => <button type="button" onClick={onClick} className="flex cursor-pointer items-center justify-between rounded-lg px-2.5 py-2 text-left text-[13px] text-ink hover:bg-surface"><span>{text}</span>{hint && <span className="text-ink-3 tabular-nums">{hint}</span>}</button>

/** Saved with a button: a date typed by hand passes through half-finished values. */
function Pick({ label, type, value, onPick }: { label: string; type: 'date' | 'datetime-local'; value: string; onPick: (v: string) => void }) {
  const [v, setV] = useState(value)
  return <div className="flex items-center gap-2 px-2.5 py-1.5"><input type={type} aria-label={label} value={v} onChange={(e) => setV(e.target.value)} className={cx(INP, 'h-9 min-w-0 flex-1 py-0! text-[13px]!')}/>
    <button type="button" disabled={!v} onClick={() => onPick(v)} className="h-9 shrink-0 rounded-lg px-2.5 text-[13px] font-medium text-primary enabled:cursor-pointer enabled:hover:bg-primary-transparent disabled:text-ink-3">Chọn</button></div>
}

function Title({ value, onSave }: { value: string; onSave: (v: string) => void }) {
  const [v, setV] = useState(value)
  const el = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { const x = el.current; if (x) { x.style.height = 'auto'; x.style.height = `${x.scrollHeight}px` } }, [v])
  const keep = () => { const s = v.trim().replace(/\s*\n\s*/g, ' '); if (!s) setV(value); else if (s !== value) onSave(s) }
  return <textarea ref={el} rows={1} aria-label="Tên việc" maxLength={300} value={v} onChange={(e) => setV(e.target.value)} onBlur={keep}
    onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); e.currentTarget.blur() } }}
    className={cx(FIELD, 'min-h-0! min-w-0 flex-1 resize-none overflow-hidden py-0.5! text-[17px]! leading-6! font-semibold! text-ink')}/>
}

function Note({ value, onSave }: { value: string; onSave: (v: string) => void }) {
  const [v, setV] = useState(value)
  return <textarea rows={5} aria-label="Ghi chú" placeholder="Thêm ghi chú" maxLength={5000} value={v} onChange={(e) => setV(e.target.value)} onBlur={() => { if (v.trim() !== value) onSave(v.trim()) }}
    className={cx(FIELD, 'block min-h-32 w-full resize-y px-4! py-3! text-sm leading-5 text-ink')}/>
}

function Steps({ steps, edit, tick, onSave }: { steps: TodoStep[]; edit: boolean; tick: boolean; onSave: (step: StepChange) => void }) {
  const [text, setText] = useState('')
  const add = () => { const v = text.trim(); if (v) { setText(''); onSave({ id: crypto.randomUUID(), title: v }) } }
  const next = steps.length ? 'Bước tiếp theo' : 'Thêm bước'
  return <div role="group" aria-label="Các bước" className="pb-1">
    {steps.map((s) => <div key={s.id} className="group flex items-center gap-3 py-0.5 pr-2 pl-4 hover:bg-surface-2">
      <Tick done={s.done} text={s.title} onClick={tick ? () => onSave({ id: s.id, done: !s.done }) : undefined}/>
      {edit ? <input key={s.title} aria-label={`Sửa bước ${s.title}`} defaultValue={s.title} maxLength={300} onBlur={(e) => { const v = e.target.value.trim(); if (!v) e.target.value = s.title; else if (v !== s.title) onSave({ id: s.id, title: v }) }}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur() }} className={cx(FIELD, 'h-9! min-w-0 flex-1 text-sm', s.done ? 'text-ink-3! line-through' : 'text-ink')}/>
        : <span className={cx('min-w-0 flex-1 py-2 text-sm break-words', s.done ? 'text-ink-3 line-through' : 'text-ink')}>{s.title}</span>}
      {edit && <button type="button" aria-label={`Xóa bước ${s.title}`} onClick={() => onSave({ id: s.id, remove: true })} className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-full text-ink-3 hover:bg-surface hover:text-ink sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100"><AppIcon name="close" size={14}/></button>}
    </div>)}
    {edit && steps.length < 50 && <label className="flex cursor-text items-center gap-3 py-0.5 pr-3 pl-4"><span className="grid size-5 shrink-0 place-items-center text-primary" aria-hidden="true"><AppIcon name="plus" size={16}/></span>
      <input value={text} maxLength={300} aria-label={next} placeholder={next} enterKeyHint="done" onChange={(e) => setText(e.target.value)} onBlur={add}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); add() } }} className={cx(FIELD, 'h-9! min-w-0 flex-1 text-sm text-ink placeholder:text-primary!')}/></label>}
  </div>
}
