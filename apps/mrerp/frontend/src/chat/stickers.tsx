import { useState } from 'react'
import { cx } from '../ui/tw'
import { STICKERS } from './api'
import { BUN, type Drawn } from './bun'
import { FROGS, MEMES } from './memes'
import './stickers.css'

// User 25/12/2026: stickers in the style of a messaging app, drawn for MRERP (no other company's artwork). A sticker is a
// name on the wire: "bao-<name>" for Bánh Bao, "meme-<name>" and "ech-<name>" for the two after it, the ADR-0196 names for the emoji ones.
/** Windows 10 has no 🧋. */
const MilkTea = () => <svg viewBox="0 0 48 48" width="100%" height="100%" aria-hidden="true"><path d="M27 3l5 -1M27 3l-3 14" fill="none" stroke="#F04438" strokeWidth={3.500} strokeLinecap="round"/><path d="M12 15h24l-3 30H15Z" fill="#E2B184" stroke="#1b1b1f" strokeWidth={2.500} strokeLinejoin="round"/><path d="M13.500 16.500h21l-.6 6h-19.800Z" fill="#FBE6D0"/><path d="M9 14.500h30" stroke="#1b1b1f" strokeWidth={4} strokeLinecap="round"/>{[[19, 40], [24, 41], [29, 40], [21, 35], [27, 35.500]].map(([x, y]) => <circle key={x} cx={x} cy={y} r={2.300} fill="#1b1b1f"/>)}</svg>

export type StickerItem = { id: string; label: string }
const DRAWN: Record<string, Drawn> = Object.fromEntries(([['bao', BUN], ['meme', MEMES], ['ech', FROGS]] as const).flatMap(([pack, all]) => Object.entries(all).map(([id, d]) => [`${pack}-${id}`, d])))
const drawn = (id: string): Drawn | undefined => Object.hasOwn(DRAWN, id) ? DRAWN[id] : undefined
const pack = (prefix: string): StickerItem[] => Object.entries(DRAWN).filter(([id]) => id.startsWith(`${prefix}-`)).map(([id, d]) => ({ id, label: d.label }))
/** What the picker offers, a tab each. */
export const PACKS: { id: string; name: string; items: StickerItem[] }[] = [
  { id: 'banh-bao', name: 'Bánh Bao', items: pack('bao') },
  { id: 'mat-meme', name: 'Mặt meme', items: pack('meme') },
  { id: 'ech-com', name: 'Ếch Cốm', items: pack('ech') },
  { id: 'bieu-tuong', name: 'Biểu tượng', items: STICKERS },
]
export const stickerLabel = (id: string): string => drawn(id)?.label ?? STICKERS.find(s => s.id === id)?.label ?? ''

/** The emoji ones stand on a small tinted tile; `still` is for the picker. */
export function Sticker({ id, size, small, still }: { id: string; size?: number; small?: boolean; still?: boolean }) {
  const b = drawn(id), s = b ? undefined : STICKERS.find(x => x.id === id)
  if (!b && !s) return <span className="rounded-2xl border border-line bg-surface px-3 py-1.5 text-[13px] text-ink-3">Nhãn dán</span>
  const px = size ?? (b ? small ? 96 : 132 : small ? 56 : 72)
  return <span role="img" aria-label={`Nhãn dán ${stickerLabel(id)}`} className={cx('grid shrink-0 place-items-center select-none', s && 'rounded-[26%]')} style={{ width: px, height: px, background: s && `color-mix(in srgb, ${s.tone} 14%, var(--color-surface))` }}>
    {b ? <svg viewBox="0 0 120 120" width="100%" height="100%" aria-hidden="true" className={cx('block overflow-visible', !still && `st-${b.move}`)}>{b.art}</svg>
      : id === 'tra-sua' ? <span style={{ width: px * .62, height: px * .62 }}><MilkTea/></span> : <span aria-hidden="true" style={{ fontSize: px * .6, lineHeight: 1 }}>{s!.face}</span>}
  </span>
}

// Suggestions while typing, like Zalo: the whole message, or the end of a short one, is a word some sticker answers to.
const plain = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd')
const clean = (t: string) => { let x = t.normalize('NFC').toLowerCase().trim().replace(/\s+/g, ' ')
  if (/[\p{L}\d]/u.test(x)) x = x.replace(/[!.?~,…]+$/, '')
  x = x.replace(/([()])\1+/g, '$1$1')
  return x.replace(/(\p{L})\1{2,}/gu, (run, letter: string) => run.length === x.length ? letter.repeat(3) : letter).replace(/\b(ha|hi|hu|he)(\1)+(h|a|i|u|e)?\b/g, '$1$1') }
/** `late`: also when the word only ends the message. The meme ones answer to everyday words, so they wait for the word alone. */
const answers = [...Object.entries(DRAWN).map(([id, d]) => ({ id, words: d.words, late: id.startsWith('bao-') })), ...STICKERS.map(s => ({ id: s.id, words: [s.label.toLowerCase()], late: true }))]
export function suggestStickers(text: string): { ids: string[]; whole: boolean } {
  const t = clean(text), none = { ids: [], whole: false }
  if (!t || t.length > 40 || text.includes('\n')) return none
  const bare = t === plain(t)
  const whole = answers.filter(a => a.words.some(w => w === t || (bare && plain(w) === t)))
  if (whole.length) return { ids: whole.slice(0, 12).map(a => a.id), whole: true }
  if (t.split(' ').length > 6) return none
  return { ids: answers.filter(a => a.late && a.words.some(w => t.endsWith(` ${w}`))).slice(0, 8).map(a => a.id), whole: false }
}
export function StickerHints({ ids, onPick, onClose }: { ids: string[]; onPick: (id: string) => void; onClose: () => void }) {
  return <div role="group" aria-label="Gợi ý nhãn dán" className="absolute bottom-[calc(100%+6px)] left-3 z-10 flex max-w-[calc(100%-24px)] animate-pop-in items-center gap-0.5 rounded-2xl border border-line bg-surface p-1.5 shadow-pop">
    <div className="flex min-w-0 gap-0.5 overflow-x-auto">{ids.map(id => <button key={id} type="button" aria-label={`Gửi nhãn dán ${stickerLabel(id)}`} title={stickerLabel(id)} onPointerDown={e => e.preventDefault()} onClick={() => onPick(id)}
      className="grid size-[76px] shrink-0 cursor-pointer place-items-center rounded-xl! border-0 bg-transparent p-0 transition-colors hover:bg-surface-2 focus-visible:shadow-ring focus-visible:outline-none"><Sticker id={id} size={drawn(id) ? 68 : 52} still/></button>)}</div>
    <button type="button" aria-label="Ẩn gợi ý" onPointerDown={e => e.preventDefault()} onClick={onClose} className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-full! border-0 bg-transparent text-lg leading-none text-ink-3 hover:bg-surface-2">×</button>
  </div>
}

export function StickerPicker({ onPick, className }: { onPick: (id: string) => void; className?: string }) {
  const [tab, setTab] = useState(PACKS[0].id), pack = PACKS.find(p => p.id === tab)!
  return <>
    <div role="group" aria-label="Bộ nhãn dán" className="mb-1.5 flex gap-1 border-b border-line pb-1.5">{PACKS.map(p => <button key={p.id} type="button" role="menuitemradio" aria-checked={p.id === tab} aria-label={p.name} title={p.name} onClick={() => setTab(p.id)}
      className={cx('grid h-10 flex-1 cursor-pointer place-items-center rounded-lg! border-0 transition-colors focus-visible:shadow-ring focus-visible:outline-none', p.id === tab ? 'bg-primary-transparent' : 'bg-transparent hover:bg-surface-2')}><span aria-hidden="true"><Sticker id={p.items[0].id} size={p.id === 'bieu-tuong' ? 28 : 36} still/></span></button>)}</div>
    <div className={cx('grid grid-cols-4 gap-1 overflow-y-auto', className)}>{pack.items.map(s => <button key={s.id} type="button" role="menuitem" aria-label={`Gửi nhãn dán ${s.label}`} title={s.label} onClick={() => onPick(s.id)}
      className="grid h-[82px] cursor-pointer place-items-center rounded-xl! border-0 bg-transparent p-0 transition-colors hover:bg-surface-2 focus-visible:shadow-ring focus-visible:outline-none"><Sticker id={s.id} size={tab === 'bieu-tuong' ? 54 : 74} still/></button>)}</div>
  </>
}
