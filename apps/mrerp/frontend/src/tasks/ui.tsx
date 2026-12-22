import { cx } from '../ui/tw'

/** Kit badge tone for a task status: in progress = info, waiting = warning, rework = danger, done = success. */
export const taskTone: Record<string, string> = { in_progress: 'paused', pending_review: 'probation', rework: 'locked', completed: 'official' }
export function ProgressBar({ value, className }: { value: number; className?: string }) {
  return <span className={cx('block h-1.5 overflow-hidden rounded-full bg-surface-2 ring-1 ring-line ring-inset', className)} aria-hidden="true"><span className={cx('block h-full rounded-full transition-[width] duration-500', value >= 100 ? 'bg-success' : 'bg-primary')} style={{ width: `${Math.max(0, Math.min(100, value))}%` }}/></span>
}

