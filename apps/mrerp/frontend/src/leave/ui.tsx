import type { ReactNode } from 'react'
import { cx } from '../ui/tw'
import { control } from '../ui/kit'

/**
 * Local building blocks for Nghỉ & Công (Tailwind kit pass). Attendance sheets stay dense grids: sticky first column
 * and header, tabular numbers, 1px hairlines; only the chrome around them follows the kit.
 */
export const fieldLabel = 'grid min-w-0 gap-1.5 text-[13px] font-medium text-ink'
export const input = cx(control, 'min-w-0')
export const textarea = cx(control, 'h-auto min-h-24 resize-y py-2 leading-relaxed')
export const hint = 'text-xs font-normal text-ink-3'
export const note = 'text-xs leading-relaxed text-ink-3'
export const textLink = 'inline-flex cursor-pointer items-center gap-1 border-0 bg-transparent p-0 text-[13px] font-medium text-primary underline-offset-2 hover:underline'
/** A file input hidden over a styled target (label). */
export const fileOverlay = '[&>input]:absolute [&>input]:inset-0 [&>input]:size-full [&>input]:cursor-pointer [&>input]:opacity-0 [&>input:disabled]:cursor-not-allowed'
export const fileButton = cx('relative inline-flex h-9 shrink-0 cursor-pointer items-center justify-center gap-1.5 overflow-hidden rounded-ctl border border-primary bg-primary px-3.5 text-sm font-medium text-white shadow-xs hover:bg-primary-hover focus-within:shadow-ring has-[input:disabled]:cursor-not-allowed has-[input:disabled]:opacity-50', fileOverlay)
export const dropZone = cx('relative grid cursor-pointer justify-items-center gap-1.5 overflow-hidden rounded-card border border-dashed border-line-2 bg-surface-2 px-5 py-7 text-center transition-colors hover:border-primary hover:bg-primary-transparent focus-within:border-primary focus-within:shadow-ring has-[input:disabled]:cursor-not-allowed has-[input:disabled]:opacity-60', fileOverlay)

/** Grid table pieces: dense cells with hairlines, sticky header row and first column. */
export const gridWrap = 'max-w-full overflow-auto overscroll-x-contain rounded-ctl border border-line bg-surface focus-visible:shadow-ring focus-visible:outline-none'
export const gridTable = 'w-max min-w-full border-separate border-spacing-0 text-[13px] text-ink-2 tabular-nums'
export const gridHead = 'sticky top-0 z-[2] h-9 border-r border-b border-line bg-surface-2 px-2 text-center text-xs font-medium whitespace-nowrap text-ink-2'
export const gridCell = 'h-9 border-r border-b border-line px-1.5 text-center align-middle'
export const gridFirst = 'sticky left-0 z-[1] border-r border-b border-line bg-surface px-3 py-1.5 text-left align-middle shadow-[1px_0_0_var(--color-line)]'

/** Pressed-button switcher (role group + aria-pressed, as the e2e suites click buttons by name). */
export function PressedTabs({ label, children }: { label: string; children: ReactNode }) {
  return <div role="group" aria-label={label} className="inline-flex h-9 max-w-full items-center gap-0.5 overflow-x-auto rounded-ctl border border-line bg-surface-2 p-0.5">{children}</div>
}
export function pressedTab(active: boolean) {
  return cx('inline-flex h-full shrink-0 cursor-pointer items-center gap-1.5 rounded-md! px-3 text-[13px] font-medium whitespace-nowrap transition-colors duration-150', active ? 'bg-surface text-ink shadow-xs ring-1 ring-line' : 'text-ink-2 hover:text-ink')
}

/** Count chip next to a heading. */
export function CountChip({ children }: { children: ReactNode }) {
  return <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[11px] font-medium text-ink-2 tabular-nums ring-1 ring-line ring-inset">{children}</span>
}
