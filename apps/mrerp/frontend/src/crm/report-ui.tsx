import type { ReactNode } from 'react'
import { AppIcon } from '../components/AppIcon'
import { cx } from '../ui/tw'
import './report-tw.css'

/**
 * Local kit pieces for the CRM report and advertising screens (Báo cáo chi phí, Tổng hợp sản phẩm, Quảng cáo).
 * They follow ui/kit.tsx; the differences are what dense finance tables and the existing headings need.
 */
type IconName = Parameters<typeof AppIcon>[0]['name']

/** Spread on every rewritten root next to the `tw` class (see report-tw.css). */
export const kit = { 'data-kit': 'crm-reports' } as const

/** EmptyState with a real heading (the e2e suites and screen readers find "Chọn Team để xem báo cáo" as a heading). */
export function ReportEmpty({ icon = 'search', title, children, className, status }: { icon?: IconName; title?: ReactNode; children?: ReactNode; className?: string; status?: boolean }) {
  return <div {...kit} className={cx('tw grid justify-items-center gap-1.5 px-6 py-12 text-center', className)} role={status ? 'status' : undefined}>
    <span className="mb-1 grid size-11 place-items-center rounded-full bg-surface-2 text-ink-3 ring-8 ring-surface-2/50"><AppIcon name={icon} size={20}/></span>
    {title && <h3 className="text-sm font-semibold text-ink">{title}</h3>}
    {children && <div className="max-w-md text-[13px] text-ink-3 [&_p]:m-0">{children}</div>}
  </div>
}

/** Loading rows for a dense ledger while the first build arrives. */
export function ReportSkeleton({ label = 'Đang tải báo cáo…', rows = 8 }: { label?: string; rows?: number }) {
  return <div {...kit} className="tw grid gap-2 p-4" role="status">
    <span className="text-xs text-ink-3">{label}</span>
    {Array.from({ length: rows }, (_, i) => <span key={i} aria-hidden="true" className="block h-7 animate-shimmer rounded bg-[linear-gradient(90deg,var(--color-surface-2)_0%,var(--color-line)_50%,var(--color-surface-2)_100%)] bg-[length:800px_100%]" style={{ opacity: 1 - i * 0.08 }}/>)}
  </div>
}

/** Error line with its retry, kit alert colours. */
export function ReportError({ children, onRetry, className }: { children: ReactNode; onRetry?: () => void; className?: string }) {
  return <div {...kit} className={cx('tw flex items-center gap-3 rounded-ctl border border-danger/20 bg-danger-transparent px-3.5 py-2 text-[13px] text-danger', className)} role="alert">
    <AppIcon name="bell" size={15}/><div className="min-w-0 flex-1 [&_p]:m-0">{children}</div>
    {onRetry && <button type="button" onClick={onRetry} className={pill}>Thử lại</button>}
  </div>
}

/** Small control sizes used across the dense report bars. */
export const pill = 'inline-flex h-7 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-ctl border border-line-2 bg-surface px-2.5 text-xs font-medium whitespace-nowrap text-ink shadow-xs transition-colors hover:enabled:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50'
export const pillPrimary = 'inline-flex h-7 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-ctl border border-primary bg-primary px-2.5 text-xs font-medium whitespace-nowrap text-white shadow-xs transition-colors hover:enabled:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50'
export const input = 'h-8 w-full rounded-ctl border border-line-2 bg-surface px-2.5 text-[13px] text-ink shadow-xs outline-none placeholder:text-ink-3 transition-[border-color,box-shadow] focus:border-primary focus:shadow-ring disabled:bg-surface-2 disabled:text-ink-3'
export const label = 'grid gap-1 text-xs font-medium text-ink-2'

/** Dense finance table cells: sticky header, right-aligned tabular numbers. */
export const dth = 'sticky top-0 z-[2] h-9 border-b border-line bg-surface-2 px-2.5 text-right align-middle text-[11px] font-medium whitespace-nowrap text-ink-2'
export const dtd = 'h-9 border-b border-line bg-surface px-2.5 text-right align-middle text-[12.5px] whitespace-nowrap text-ink tabular-nums'

/** %CPQC and status tones: g ≤ 30 %, w 30–33 %, b > 33 %, n not enough numbers. */
export const toneChip: Record<string, string> = {
  g: 'bg-success-transparent text-success', w: 'bg-warning-transparent text-warning', b: 'bg-danger-transparent text-danger', n: 'bg-surface-2 text-ink-3 ring-1 ring-inset ring-line',
}
export const toneFill: Record<string, string> = { g: 'fill-success', w: 'fill-warning', b: 'fill-danger', n: 'fill-ink-3', off: 'fill-line-2' }
export const toneBg: Record<string, string> = { g: 'bg-success', w: 'bg-warning', b: 'bg-danger', n: 'bg-ink-3' }
