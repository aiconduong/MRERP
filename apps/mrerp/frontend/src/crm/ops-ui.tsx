import type { ReactNode } from 'react'
import { cx } from '../ui/tw'
import './ops-kit.css'
import './ops-base.css'

/**
 * Local pieces for the rewritten CRM operations screens (orders, connections). Every root that uses Tailwind here
 * carries `data-kit="crm-ops"` + `tw` (see ops-kit.css); `kitRoot` spreads both. Dense tables: 13px rows, sticky
 * header, tabular numbers.
 */
export const kitRoot = { 'data-kit': 'crm-ops' } as const

export const denseTh = 'sticky top-0 z-[2] h-9 border-b border-line bg-surface-2 px-3 text-left align-middle text-xs font-medium whitespace-nowrap text-ink-2'
export const denseTd = 'border-b border-line px-3 py-2 align-top text-[13px] leading-snug text-ink-2'
export const num = 'text-right tabular-nums whitespace-nowrap'
export const muted = 'text-ink-3'
export const fieldLabel = 'grid min-w-0 gap-1.5 text-[13px] font-medium text-ink'
export const menuItem = 'flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-2 text-left text-[13px] text-ink no-underline hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50'
export const linkButton = 'inline cursor-pointer text-left font-medium text-ink underline decoration-line-2 underline-offset-[3px] hover:decoration-current focus-visible:shadow-ring focus-visible:outline-none'
export const textLink = 'font-medium text-primary underline-offset-2 hover:underline'

/** Small "label: value" fact used in sheets and panels. */
export function Fact({ label, children, className }: { label: ReactNode; children: ReactNode; className?: string }) {
  return <div className={cx('grid min-w-0 gap-0.5', className)}><dt className="text-xs text-ink-3">{label}</dt><dd className="min-w-0 text-sm [overflow-wrap:anywhere] text-ink">{children}</dd></div>
}

/** A section title inside a sheet or dialog. */
export function SheetSection({ title, children, actions }: { title: ReactNode; children: ReactNode; actions?: ReactNode }) {
  return <section className="grid gap-3 border-t border-line px-6 py-5 max-sm:px-4">
    <div className="flex items-center justify-between gap-3"><h3 className="text-[13px] font-semibold tracking-wide text-ink-2 uppercase">{title}</h3>{actions}</div>
    {children}
  </section>
}
