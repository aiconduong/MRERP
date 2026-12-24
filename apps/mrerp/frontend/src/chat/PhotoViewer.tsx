// ADR-0199: a photo of the conversation on the whole screen: zoom, drag, turn, step through the others, download, and act on its message.
import { useEffect, useRef, useState, type PointerEvent as PE } from 'react'
import { AppIcon } from '../components/AppIcon'
import { cx } from '../ui/tw'
import { REACTIONS, type ChatFile, type ChatMessage } from './api'

export type Photo = { file: ChatFile; message: ChatMessage }
const MAX = 6
const tool = 'grid h-10 min-w-10 shrink-0 cursor-pointer place-items-center rounded-full! border-0 bg-white/12 px-2 text-white transition-colors hover:bg-white/25 focus-visible:outline-2! focus-visible:outline-white disabled:cursor-default disabled:opacity-35'

const word = 'inline-flex h-10 shrink-0 cursor-pointer items-center gap-2 rounded-full! border-0 bg-white/12 px-4 text-sm font-medium text-white transition-colors hover:bg-white/25 focus-visible:outline-2! focus-visible:outline-white'

export function PhotoViewer({ photos, at, when, onStep, onClose, onReact, onReply, onForward }: {
  photos: Photo[]; at: number; when: (iso: string) => string; onStep: (at: number) => void; onClose: () => void
  /** Without these the photo is only looked at (the list of what was sent before). */
  onReact?: (m: ChatMessage, emoji: string) => void; onReply?: (m: ChatMessage) => void; onForward?: (m: ChatMessage) => void
}) {
  const [view, setView] = useState({ scale: 1, x: 0, y: 0, turn: 0 })
  const stage = useRef<HTMLDivElement>(null), box = useRef<HTMLDivElement>(null)
  const fingers = useRef(new Map<number, { x: number; y: number }>()), moved = useRef(0), pinch = useRef(0)
  const photo = photos[at], m = photo.message
  const step = (by: number) => { if (photos[at + by]) onStep(at + by) }
  const zoom = (by: number) => setView(v => { const scale = Math.min(MAX, Math.max(1, v.scale * by)); return scale === 1 ? { ...v, scale, x: 0, y: 0 } : { ...v, scale, x: v.x * scale / v.scale, y: v.y * scale / v.scale } })
  useEffect(() => { setView({ scale: 1, x: 0, y: 0, turn: 0 }) }, [photo.file.url])
  useEffect(() => { const back = document.activeElement as HTMLElement | null; box.current?.focus(); return () => back?.focus?.({ preventScroll: true }) }, [])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (document.querySelectorAll('[role=dialog]').length > 1) return // Chuyển tiếp is open on top: the keys are its
      const act: Record<string, () => void> = { Escape: onClose, ArrowLeft: () => step(-1), ArrowRight: () => step(1), '+': () => zoom(1.4), '=': () => zoom(1.4), '-': () => zoom(1 / 1.4) }
      if (act[e.key]) { e.preventDefault(); e.stopPropagation(); act[e.key]() }
    }
    document.addEventListener('keydown', key, true); return () => document.removeEventListener('keydown', key, true)
  })
  useEffect(() => { // React's own wheel listener may not stop the page from scrolling
    const el = stage.current!, wheel = (e: WheelEvent) => { e.preventDefault(); zoom(e.deltaY < 0 ? 1.15 : 1 / 1.15) }
    el.addEventListener('wheel', wheel, { passive: false }); return () => el.removeEventListener('wheel', wheel)
  }, [])
  const apart = () => { const [a, b] = [...fingers.current.values()]; return b ? Math.hypot(a.x - b.x, a.y - b.y) : 0 }
  function down(e: PE) { if ((e.target as HTMLElement).closest('button')) return; stage.current!.setPointerCapture(e.pointerId); if (!fingers.current.size) moved.current = 0; fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY }); pinch.current = apart() }
  function move(e: PE) {
    const was = fingers.current.get(e.pointerId); if (!was) return
    const dx = e.clientX - was.x, dy = e.clientY - was.y
    fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (fingers.current.size > 1) { const now = apart(); if (pinch.current) zoom(now / pinch.current); pinch.current = now; moved.current = 0; return }
    if (view.scale > 1) setView(v => ({ ...v, x: v.x + dx, y: v.y + dy })); else moved.current += dx
  }
  function up(e: PE) {
    if (!fingers.current.delete(e.pointerId)) return
    if (!fingers.current.size && view.scale === 1 && Math.abs(moved.current) > 60) step(moved.current < 0 ? 1 : -1) // a swipe
    pinch.current = 0
  }
  return <div ref={box} role="dialog" aria-modal="true" aria-label="Xem ảnh" tabIndex={-1} className="tw fixed inset-0 z-[85] flex flex-col bg-[#101114] text-white outline-none!">
    <header className="flex items-center gap-2 px-4 py-3 max-md:px-2">
      <span className="grid min-w-0 flex-1"><b className="truncate text-sm font-semibold">{m.mine ? 'Bạn' : m.sender.name}</b><small className="truncate text-xs text-white/70">{when(m.at)}{photos.length > 1 && ` · Ảnh ${at + 1}/${photos.length}`}</small></span>
      <button type="button" aria-label="Thu nhỏ" title="Thu nhỏ" className={cx(tool, 'max-md:hidden')} disabled={view.scale <= 1} onClick={() => zoom(1 / 1.4)}><span aria-hidden="true" className="text-xl leading-none">−</span></button>
      <button type="button" aria-label="Về cỡ vừa màn hình" title="Về cỡ vừa màn hình" className={cx(tool, 'text-xs tabular-nums max-md:hidden')} onClick={() => setView(v => ({ ...v, scale: 1, x: 0, y: 0 }))}>{Math.round(view.scale * 100)}%</button>
      <button type="button" aria-label="Phóng to" title="Phóng to" className={cx(tool, 'max-md:hidden')} disabled={view.scale >= MAX} onClick={() => zoom(1.4)}><AppIcon name="plus" size={18} /></button>
      <button type="button" aria-label="Xoay ảnh" title="Xoay ảnh" className={tool} onClick={() => setView(v => ({ ...v, turn: v.turn + 90 }))}><AppIcon name="rotate" size={18} /></button>
      <a href={photo.file.url} download={photo.file.name} aria-label="Tải xuống" title="Tải xuống" className={tool}><AppIcon name="download" size={18} /></a>
      <button type="button" aria-label="Đóng ảnh" title="Đóng" className={tool} onClick={onClose}><AppIcon name="close" size={18} /></button>
    </header>
    <div ref={stage} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onDoubleClick={() => setView(v => v.scale > 1 ? { ...v, scale: 1, x: 0, y: 0 } : { ...v, scale: 2.5 })}
      className={cx('relative grid min-h-0 flex-1 touch-none place-items-center overflow-hidden px-4 select-none', view.scale > 1 ? 'cursor-grab active:cursor-grabbing' : 'cursor-zoom-in')}>
      <img src={photo.file.url} alt={photo.file.name} draggable={false} className="max-h-full max-w-full object-contain" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale}) rotate(${view.turn}deg)`, maxHeight: stage.current ? (view.turn % 180 ? stage.current.clientWidth - 32 : stage.current.clientHeight) : undefined, maxWidth: stage.current ? (view.turn % 180 ? stage.current.clientHeight : stage.current.clientWidth - 32) : undefined }} />
      {at > 0 && <button type="button" aria-label="Ảnh trước" className={cx(tool, 'absolute left-4 max-md:left-2')} onClick={() => step(-1)}><AppIcon name="chevronLeft" size={20} /></button>}
      {at < photos.length - 1 && <button type="button" aria-label="Ảnh sau" className={cx(tool, 'absolute right-4 max-md:right-2')} onClick={() => step(1)}><span className="grid -scale-x-100"><AppIcon name="chevronLeft" size={20} /></span></button>}
    </div>
    {onReact && onForward && <footer className="grid justify-items-center gap-2 px-4 py-3 max-md:px-2">
      {m.text && <p className="line-clamp-2 max-w-2xl text-center text-sm text-white/90">{m.text}</p>}
      <div className="flex flex-wrap items-center justify-center gap-1.5">
        <div role="group" aria-label="Thả cảm xúc" className="flex rounded-full bg-white/12 px-1.5">{REACTIONS.map(emoji => { const felt = m.reactions.find(x => x.emoji === emoji)
          return <button key={emoji} type="button" aria-label={`Thả ${emoji}`} aria-pressed={!!felt?.mine} onClick={() => onReact(m, emoji)} className={cx('flex h-10 min-w-9 cursor-pointer items-center justify-center gap-0.5 rounded-full! border-0 text-lg leading-none text-white focus-visible:outline-2! focus-visible:outline-white', felt?.mine ? 'bg-white/30' : 'bg-transparent hover:bg-white/15')}>{emoji}{felt && <span className="text-xs tabular-nums">{felt.count}</span>}</button> })}</div>
        {onReply && <button type="button" className={word} onClick={() => onReply(m)}><AppIcon name="returned" size={16} />Trả lời</button>}
        <button type="button" className={word} onClick={() => onForward(m)}><AppIcon name="share" size={16} />Chuyển tiếp</button>
      </div>
    </footer>}
  </div>
}
