import { useEffect, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Avatar } from '../ui/kit'
import { cx } from '../ui/tw'
import { initials } from './calendarUtils'

/** Avatar of a person: photo when there is one, otherwise initials (work.mrecom PersonAvatar). */
export function PersonAvatar({ name, seed, avatar, size = 24 }: { name?: string | null; seed?: string | null; avatar?: string | null; size?: number }) {
  if (avatar) return <img src={avatar} alt="" style={{ width: size, height: size }} className="shrink-0 rounded-full object-cover"/>
  return <Avatar name={initials(name)} seed={seed || name || '?'} size={size}/>
}

/** Centered overlay dialog (work.mrecom: fixed inset-0 bg-black/50, click outside or Esc closes).
 *  A column, so a dialog taller than the visible screen (browser bars, status bar, home bar) shrinks into it and scrolls inside. */
export function Overlay({ onClose, busy = false, z = 'z-[70]', top = false, className, children, label }: { onClose: () => void; busy?: boolean; z?: 'z-[65]' | 'z-[70]'; top?: boolean; className?: string; children: ReactNode; label: string }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape' && !busy) onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, busy])
  return createPortal(<div className={cx('tw fixed inset-0 flex flex-col items-center bg-ink/45 px-3 pb-[max(12px,env(safe-area-inset-bottom))] backdrop-blur-[2px]', top ? 'justify-start pt-6 max-sm:pt-[max(12px,env(safe-area-inset-top))]' : 'justify-center pt-[max(12px,env(safe-area-inset-top))]', z)} onMouseDown={event => { if (event.target === event.currentTarget && !busy) onClose() }}>
    <div role="dialog" aria-modal="true" aria-label={label} className={cx('flex w-full animate-pop-in flex-col overflow-hidden rounded-2xl border border-line bg-surface text-ink shadow-pop', className)} style={{ fontFamily: 'var(--font)' }}>{children}</div>
  </div>, document.body)
}

export const sectionTitle = 'text-[11px] font-semibold tracking-wide text-ink-3 uppercase'
