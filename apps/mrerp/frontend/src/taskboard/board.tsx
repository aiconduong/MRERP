import { useState } from 'react'
import { AppIcon } from '../components/AppIcon'
import { cx } from '../ui/tw'
import { AssigneeStack, PRIORITY_ICONS, STATUSES, formatDue, priorityInfo } from './shared'
import { StepProgress } from './steps'
import type { TbStatus, TbTask } from './types'

/** Kanban card (work.mrecom TaskCard): priority arrow, title, description, assignees, files, comments, due label. */
export function TaskCard({ task, onClick, onDragStart, isDragging }: { task: TbTask; onClick: () => void; onDragStart: (task: TbTask) => void; isDragging: boolean }) {
  const pri = priorityInfo(task.priority)
  const due = formatDue(task.due_date, task.status, task.completed_at)
  return <div role="button" tabIndex={0} draggable aria-label={`Mở task ${task.title}`}
    onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', task.id); onDragStart(task) }}
    onClick={onClick} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick() } }}
    className={cx('group cursor-grab rounded-lg border bg-surface p-3 shadow-xs transition select-none hover:border-primary hover:shadow-card focus-visible:shadow-ring focus-visible:outline-none active:cursor-grabbing',
      isDragging ? 'scale-95 border-primary opacity-40' : 'border-line')}>
    <div className="mb-2 flex items-start gap-2">
      <span className={cx('mt-0.5 shrink-0 text-xs font-bold', pri.color)} title={pri.label}>{PRIORITY_ICONS[task.priority]}</span>
      <p className="line-clamp-2 text-sm leading-snug font-semibold [overflow-wrap:anywhere] text-ink">{task.title}</p>
    </div>
    {task.description && <p className="mb-2.5 ml-4 line-clamp-2 text-xs text-ink-3">{task.description}</p>}
    <StepProgress steps={task.steps} compact className="mb-2.5 ml-4"/>
    <div className="ml-4 flex items-center justify-between gap-2">
      <AssigneeStack assignees={task.assignees}/>
      <div className="ml-auto flex items-center gap-2 text-xs text-ink-3">
        {(task.attachment_count ?? 0) > 0 && <span className="inline-flex items-center gap-0.5"><AppIcon name="paperclip" size={12}/>{task.attachment_count}</span>}
        {(task.comment_count ?? 0) > 0 && <span className="inline-flex items-center gap-0.5"><AppIcon name="comment" size={12}/>{task.comment_count}</span>}
        {due && <span className={due.color}>{due.label}</span>}
      </div>
    </div>
  </div>
}

/** Six status columns with HTML5 drag & drop (work.mrecom KanbanColumn + handleDrop). `tinted` = group panel look. */
export function KanbanBoard({ tasks, onOpen, onMove, tinted = false }: { tasks: TbTask[]; onOpen: (task: TbTask) => void; onMove: (task: TbTask, status: TbStatus) => void; tinted?: boolean }) {
  const [dragTask, setDragTask] = useState<TbTask | null>(null)
  const [dragOver, setDragOver] = useState<string | null>(null)
  const end = () => { setDragTask(null); setDragOver(null) }
  const drop = (status: TbStatus) => {
    const moving = dragTask
    end()
    if (moving && moving.status !== status) onMove(moving, status)
  }
  return <div className="flex h-full items-stretch gap-4 overflow-x-auto pb-2" onDragEnd={end}>
    {STATUSES.map((s) => {
      const column = tasks.filter((t) => t.status === s.key)
      const over = dragOver === s.key
      return <section key={s.key} aria-label={`${s.label} (${column.length})`} className="flex min-h-0 max-w-[320px] min-w-[260px] flex-1 flex-col"
        onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; if (dragOver !== s.key) setDragOver(s.key) }}
        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(null) }}
        onDrop={(e) => { e.preventDefault(); drop(s.key) }}>
        <header className={cx('mb-3 flex shrink-0 items-center gap-2 rounded-lg border px-3 py-2 transition', tinted ? cx(s.badge, 'border-line') : 'border-line bg-surface', over && 'border-primary ring-2 ring-primary/30')}>
          <span className={cx('size-2 shrink-0 rounded-full', s.dot)}/>
          <span className={cx('flex-1 text-[13px] font-semibold', !tinted && 'text-ink')}>{s.label}</span>
          <span className={cx('rounded-full px-1.5 text-xs font-semibold tabular-nums', tinted ? 'opacity-70' : 'bg-surface-2 text-ink-2')}>{column.length}</span>
        </header>
        <div className={cx('grid min-h-0 flex-1 content-start gap-2.5 overflow-y-auto rounded-lg p-1 transition', over && 'bg-primary-transparent/60 ring-2 ring-primary/30')}>
          {column.map((t) => <TaskCard key={t.id} task={t} isDragging={dragTask?.id === t.id} onDragStart={setDragTask} onClick={() => { if (!dragTask) onOpen(t) }}/>)}
          {column.length === 0 && <p className={cx('py-8 text-center text-sm transition', over ? 'font-medium text-primary' : 'text-ink-3')}>{over ? '+ Thả vào đây' : 'Trống'}</p>}
        </div>
      </section>
    })}
  </div>
}
