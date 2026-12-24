import { useState } from 'react'
import { AppIcon } from '../components/AppIcon'
import { cx } from '../ui/tw'
import { AssigneeStack, PRIORITY_ICONS, STATUSES, formatDue, priorityInfo } from './shared'
import { StepProgress } from './steps'
import type { TbStatus, TbTask } from './types'

/** Kanban card: the title, and only what this task has of priority, steps, people, files, comments and due date. */
export function TaskCard({ task, onClick, onDragStart, isDragging }: { task: TbTask; onClick: () => void; onDragStart: (task: TbTask) => void; isDragging: boolean }) {
  const pri = priorityInfo(task.priority)
  const due = formatDue(task.due_date, task.status, task.completed_at)
  return <div role="button" tabIndex={0} draggable aria-label={`Mở task ${task.title}`}
    onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', task.id); onDragStart(task) }}
    onClick={onClick} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick() } }}
    className={cx('group cursor-grab rounded-lg border bg-surface p-3 shadow-xs transition select-none hover:border-primary hover:shadow-card focus-visible:shadow-ring focus-visible:outline-none active:cursor-grabbing',
      isDragging ? 'scale-95 border-primary opacity-40' : 'border-line')}>
    <div className="flex items-start gap-1.5">
      {task.priority !== 'normal' && <span className={cx('mt-0.5 shrink-0 text-xs font-bold', pri.color)} title={pri.label}>{PRIORITY_ICONS[task.priority]}</span>}
      <p className="line-clamp-2 text-sm leading-snug font-semibold [overflow-wrap:anywhere] text-ink">{task.title}</p>
    </div>
    <StepProgress steps={task.steps} compact className="mt-2.5"/>
    <div className="mt-2.5 flex items-center justify-between gap-2 empty:hidden">
      <AssigneeStack assignees={task.assignees}/>
      <div className="ml-auto flex items-center gap-2 text-xs text-ink-3">
        {(task.attachment_count ?? 0) > 0 && <span className="inline-flex items-center gap-0.5"><AppIcon name="paperclip" size={12}/>{task.attachment_count}</span>}
        {(task.comment_count ?? 0) > 0 && <span className="inline-flex items-center gap-0.5"><AppIcon name="comment" size={12}/>{task.comment_count}</span>}
        {due && <span className={due.color}>{due.label}</span>}
      </div>
    </div>
  </div>
}

/** Columns kept out of sight until a task is in them or is being dragged. */
const RARE: TbStatus[] = ['on_hold', 'cancelled']

/** Status columns with HTML5 drag & drop. */
export function KanbanBoard({ tasks, onOpen, onMove }: { tasks: TbTask[]; onOpen: (task: TbTask) => void; onMove: (task: TbTask, status: TbStatus) => void }) {
  const [dragTask, setDragTask] = useState<TbTask | null>(null)
  const [dragOver, setDragOver] = useState<string | null>(null)
  const end = () => { setDragTask(null); setDragOver(null) }
  const drop = (status: TbStatus) => {
    const moving = dragTask
    end()
    if (moving && moving.status !== status) onMove(moving, status)
  }
  return <div className="flex h-full items-stretch gap-3 overflow-x-auto pb-2" onDragEnd={end}>
    {STATUSES.filter((s) => dragTask || !RARE.includes(s.key) || tasks.some((t) => t.status === s.key)).map((s) => {
      const column = tasks.filter((t) => t.status === s.key)
      const over = dragOver === s.key
      return <section key={s.key} aria-label={`${s.label} (${column.length})`} className="flex min-h-0 min-w-[180px] flex-1 flex-col rounded-lg bg-surface-2/60 p-2"
        onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; if (dragOver !== s.key) setDragOver(s.key) }}
        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(null) }}
        onDrop={(e) => { e.preventDefault(); drop(s.key) }}>
        <header className="flex shrink-0 items-center gap-2 px-1.5 pt-1 pb-2.5 text-[13px]">
          <span className={cx('size-2 shrink-0 rounded-full', s.dot)}/><span className="font-semibold text-ink">{s.label}</span>
          {column.length > 0 && <span className="text-xs text-ink-3 tabular-nums">{column.length}</span>}
        </header>
        <div className={cx('grid min-h-0 flex-1 content-start gap-2 overflow-y-auto rounded-lg transition', over && 'bg-primary-transparent/60 ring-2 ring-primary/30')}>
          {column.map((t) => <TaskCard key={t.id} task={t} isDragging={dragTask?.id === t.id} onDragStart={(task) => window.setTimeout(() => setDragTask(task))} onClick={() => { if (!dragTask) onOpen(t) }}/>)}
        </div>
      </section>
    })}
  </div>
}
