import type { ReactNode } from 'react'
import { cx } from '../ui/tw'

/**
 * Local primitives for the "core" group (Cài đặt, Hồ sơ của tôi, Quản trị, Tiến độ and the shell's menus).
 * Kept here instead of ui/kit.tsx, which is shared and frozen for this pass.
 */

/** A section heading for screens whose page title is already the top bar's <h1>: same look as PageHeader, one level down. */
export function ScreenHeader({ eyebrow, title, description, aside, titleId }: { eyebrow?: ReactNode; title: ReactNode; description?: ReactNode; aside?: ReactNode; titleId?: string }) {
  return <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
    <div className="grid min-w-0 gap-1">
      {eyebrow && <p className="text-xs font-medium tracking-[0.04em] text-ink-3 uppercase">{eyebrow}</p>}
      <h2 id={titleId} className="text-[22px] leading-tight font-semibold tracking-[-0.01em] text-ink">{title}</h2>
      {description && <p className="max-w-2xl text-sm text-ink-2">{description}</p>}
    </div>
    {aside && <div className="flex flex-wrap items-center gap-2">{aside}</div>}
  </header>
}

/**
 * Switch: a real checkbox stretched invisibly over its row (so a click anywhere on the row, `.check()` and Space all
 * reach it) followed by the painted track. Place it inside a `relative` label; it must stay the track's previous sibling.
 */
export const switchInput = 'peer absolute! inset-0 z-[1] m-0! size-full! cursor-pointer appearance-none opacity-0! pointer-events-auto! disabled:cursor-not-allowed'
export function SwitchTrack({ className }: { className?: string }) {
  return <span aria-hidden="true" className={cx('relative inline-block h-5 w-9 shrink-0 rounded-full bg-line-2 transition-colors duration-150 peer-checked:bg-primary peer-focus-visible:shadow-ring peer-disabled:opacity-50',
    'after:absolute after:top-0.5 after:left-0.5 after:size-4 after:rounded-full after:bg-white after:shadow-xs after:transition-transform after:duration-150 peer-checked:after:translate-x-4', className)}/>
}

/** Popover surface for the shell's menus (gear, bell, account, product switcher). */
export const popover = 'tw absolute z-[95] overflow-hidden rounded-xl! border border-line! bg-surface text-ink shadow-pop! animate-pop-in'
export const menuItem = 'flex w-full cursor-pointer items-center gap-2.5 rounded-lg! px-2.5 py-2 text-left text-sm font-medium text-ink no-underline transition-colors duration-150 hover:bg-surface-2 focus-visible:bg-surface-2 focus-visible:outline-none'

/** Small "label: value" fact used in identity bands and security lists. */
export function Fact({ label, children }: { label: ReactNode; children: ReactNode }) {
  return <div className="grid min-w-0 gap-0.5"><dt className="text-xs text-ink-3">{label}</dt><dd className="m-0 truncate text-sm font-medium text-ink">{children}</dd></div>
}
