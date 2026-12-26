// Fingers on a message, like Messenger (user 25/12/2026): hold for feelings and actions, swipe to answer, two taps for ❤️.
import { useEffect, useRef, type ReactNode, type TouchEvent } from 'react'
import { AppIcon } from '../components/AppIcon'
import { cx } from '../ui/tw'
import { REACTIONS } from './api'

const HOLD = 420, REPLY_AT = 46, FAR = 68, EDGE = 24
/** The main pointer is a finger: a phone or a tablet, whatever its width. */
export const isTouch = () => window.matchMedia('(pointer: coarse)').matches

export function TouchRow({ mine, className, onHold, onReply, onLike, children }: { mine: boolean; className: string; onHold: (row: HTMLElement) => void; onReply?: () => void; onLike?: () => void; children: ReactNode }) {
  const row = useRef<HTMLDivElement>(null), hint = useRef<HTMLSpanElement>(null)
  const f = useRef({ x: 0, y: 0, far: 0, timer: 0, held: false, moved: false, sideways: false, tapped: 0 })
  useEffect(() => { const it = f.current; return () => window.clearTimeout(it.timer) }, [])
  const slide = (far: number, back = false) => {
    f.current.far = far
    if (row.current) { row.current.style.transition = back ? 'transform .18s ease-out' : 'none'; row.current.style.transform = far ? `translateX(${mine ? -far : far}px)` : '' }
    if (hint.current) hint.current.style.opacity = String(Math.min(1, far / REPLY_AT))
  }
  const start = (e: TouchEvent) => {
    const it = f.current, at = e.touches[0]; window.clearTimeout(it.timer)
    Object.assign(it, { x: at.clientX, y: at.clientY, held: false, moved: e.touches.length > 1, sideways: false })
    if (!it.moved) it.timer = window.setTimeout(() => { it.held = true; navigator.vibrate?.(12); if (row.current) onHold(row.current) }, HOLD)
  }
  const move = (e: TouchEvent) => {
    const it = f.current, dx = e.touches[0].clientX - it.x, dy = e.touches[0].clientY - it.y
    if (it.held) return
    if (!it.moved && Math.hypot(dx, dy) > 9) { it.moved = true; window.clearTimeout(it.timer); it.sideways = !!onReply && it.x > EDGE && Math.abs(dx) > Math.abs(dy) * 1.4 }
    if (it.sideways) slide(Math.min(FAR, Math.max(0, mine ? -dx : dx)))
  }
  const stop = (e: TouchEvent, given = false) => {
    const it = f.current, far = it.far; window.clearTimeout(it.timer)
    if (far) slide(0, true)
    if (it.held && e.cancelable) e.preventDefault() // else the lifted finger presses what has just opened under it
    if (given) return
    if (it.sideways && far >= REPLY_AT) { onReply?.(); return }
    if (it.moved || it.held || (e.target as Element).closest('button,a')) return
    if (e.timeStamp - it.tapped < 300) { it.tapped = 0; onLike?.() } else it.tapped = e.timeStamp
  }
  return <div ref={row} className={cx('relative [touch-action:pan-y] pointer-coarse:select-none pointer-coarse:[-webkit-touch-callout:none]', className)} onTouchStart={start} onTouchMove={move} onTouchEnd={stop} onTouchCancel={e => stop(e, true)}
    onContextMenu={e => { if (isTouch()) e.preventDefault() }} onClickCapture={e => { if (f.current.held) { f.current.held = false; e.preventDefault(); e.stopPropagation() } }}>
    <span ref={hint} aria-hidden="true" className={cx('pointer-events-none absolute top-1/2 grid size-8 -translate-y-1/2 place-items-center rounded-full bg-surface text-ink-2 opacity-0 shadow-xs', mine ? '-right-11' : '-left-11')}><AppIcon name="returned" size={16} /></span>
    {children}
  </div>
}

export type MessageAction = { label: string; short: string; icon: ReactNode; danger?: boolean; run: () => void }
/** What holding a message shows: the feelings by the message, the actions along the bottom of the screen. */
export function HoldMenu({ row, mine, felt, actions, onFeel, onClose }: { row: DOMRect; mine: boolean; felt: string[] | null; actions: MessageAction[]; onFeel: (emoji: string) => void; onClose: () => void }) {
  useEffect(() => { const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }; document.addEventListener('keydown', key); return () => document.removeEventListener('keydown', key) }, [onClose])
  return <div className="fixed inset-0 z-[105]">
    <button type="button" tabIndex={-1} aria-label="Đóng" className="absolute inset-0 animate-pop-in border-0 rounded-none! bg-black/25 p-0" onClick={onClose} />
    <div role="menu" aria-label="Tùy chọn tin nhắn" className="pointer-events-none absolute inset-0 [&>*]:pointer-events-auto">
      {felt && <div role="group" aria-label="Thả cảm xúc" style={{ top: Math.min(Math.max(12, row.top - 58), innerHeight - 170) }} className={cx('absolute flex animate-pop-in gap-0.5 rounded-full border border-line bg-surface px-2 py-1.5 shadow-pop', mine ? 'right-3' : 'left-3')}>
        {REACTIONS.map(emoji => <button key={emoji} type="button" role="menuitemcheckbox" aria-checked={felt.includes(emoji)} aria-label={`Thả ${emoji}`} onClick={() => onFeel(emoji)} className={cx('grid size-11 cursor-pointer place-items-center rounded-full! border-0 p-0 text-[28px] leading-none active:scale-125', felt.includes(emoji) ? 'bg-primary-transparent' : 'bg-transparent')}>{emoji}</button>)}</div>}
      <div className="absolute inset-x-0 bottom-0 flex justify-around border-t border-line bg-surface px-1 pt-2 pb-[max(8px,env(safe-area-inset-bottom))]">
        {actions.map(a => <button key={a.label} type="button" role="menuitem" aria-label={a.label} onClick={a.run} className={cx('grid min-w-12 flex-1 cursor-pointer justify-items-center gap-1 rounded-lg! border-0 bg-transparent px-0.5 py-1.5 text-[11.5px] font-medium whitespace-nowrap active:bg-surface-2', a.danger ? 'text-danger' : 'text-ink')}>{a.icon}{a.short}</button>)}</div>
    </div>
  </div>
}
