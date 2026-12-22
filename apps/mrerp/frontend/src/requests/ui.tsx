import type { ReactNode } from 'react'
import { Badge, Skeleton } from '../ui/kit'
import { cx } from '../ui/tw'
import type { ApprovalLevel, ApprovalStatus } from '../types'
import { levelLabel } from './format'

/**
 * Small pieces the Yêu cầu screens share (local Dreams + Tailwind branch). Tones come from the kit tokens; the field
 * wrapper keeps the old `err` marker because RequestForm scrolls to the first `.rq-form .err`.
 */

const STATUS_TONE: Record<ApprovalStatus, string> = { in_review: 'primary', rejected: 'terminated', refused: 'terminated', approved: 'official', cancelled: 'neutral' }
export function StatusBadge({ status, children }: { status: ApprovalStatus; children: ReactNode }) {
  return <Badge tone={STATUS_TONE[status] ?? 'neutral'}>{children}</Badge>
}

const LEVEL_TONE: Record<ApprovalLevel, string> = { high: 'terminated', medium: 'probation', low: 'official' }
export function LevelBadge({ level }: { level: ApprovalLevel }) {
  return <Badge tone={LEVEL_TONE[level]} dot={false}>{levelLabel(level)}</Badge>
}

export const dueTone = (tone: string) => tone === 'over' ? 'font-medium text-danger' : tone === 'today' ? 'font-medium text-warning' : tone === 'muted' ? 'text-ink-3' : 'text-ink-2'

/** Label + control + inline error; `as="div"` when the control is a group of buttons. */
export function Field({ label, hint, error, as: Tag = 'label', className, children }: { label: ReactNode; hint?: ReactNode; error?: string | false; as?: 'label' | 'div'; className?: string; children: ReactNode }) {
  return <Tag className={cx('grid min-w-0 content-start gap-1.5', error && 'err', className)}>
    <span className="text-[13px] font-medium text-ink">{label}{hint && <em className="font-normal not-italic text-ink-3"> · {hint}</em>}</span>
    {children}
    {error && <small className="text-xs text-danger">{error}</small>}
  </Tag>
}

/** A pill toggle (kind of goods, level, resource type). */
export const pick = (on: boolean, tone?: string) => cx('inline-flex h-8 cursor-pointer items-center rounded-ctl! border px-3 text-[13px] font-medium transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-50',
  !on ? 'border-line-2 bg-surface text-ink-2 hover:bg-surface-2 hover:text-ink'
    : tone === 'high' ? 'border-danger bg-danger text-white' : tone === 'medium' ? 'border-warning bg-warning text-white' : tone === 'low' ? 'border-success bg-success text-white'
      : 'border-primary bg-primary-transparent text-primary ring-1 ring-primary ring-inset')

export const textarea = 'min-h-20 w-full rounded-ctl! border border-line-2! bg-surface px-3 py-2 text-sm text-ink shadow-xs outline-none! placeholder:text-ink-3 transition-[border-color,box-shadow] duration-150 focus:border-primary! focus:shadow-ring resize-y [.err_&]:border-danger!'

export function ListSkeleton({ rows = 6 }: { rows?: number }) {
  return <div role="status" className="grid">
    <span className="sr-only">Đang tải…</span>
    {Array.from({ length: rows }, (_, index) => <div key={index} className="flex items-center gap-4 border-b border-line px-4 py-3.5">
      <span className="grid flex-1 gap-1.5"><Skeleton className="h-3 w-2/5"/><Skeleton className="h-2.5 w-3/5"/></span>
      <Skeleton className="h-5 w-24 rounded-full"/><Skeleton className="h-3 w-16 max-sm:hidden"/><Skeleton className="h-3 w-20"/>
    </div>)}
  </div>
}

/** Section of a side panel: small uppercase title, then content. */
export function PanelSection({ title, children, className, ...aria }: { title?: ReactNode; children: ReactNode; className?: string; 'aria-label'?: string }) {
  return <section className={cx('border-b border-line px-5 py-4', className)} {...aria}>
    {title && <h3 className="mb-2.5 text-xs font-semibold tracking-wide text-ink-3 uppercase">{title}</h3>}
    {children}
  </section>
}
