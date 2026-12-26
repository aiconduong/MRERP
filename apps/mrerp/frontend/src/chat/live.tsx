// Tin nhắn, đợt 1: who is in the app, who is writing, who has read, pinned messages, link cards and finding words.
import { useEffect, useState, type ReactNode } from 'react'
import { AppIcon } from '../components/AppIcon'
import { Avatar } from '../ui/kit'
import { cx } from '../ui/tw'
import { vn } from '../taskboard/shared'
import { initials } from './looks'
import type { ChatPerson, LinkCard as Link, Pin, Seen } from './api'

const small = 'grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg! border-0 bg-transparent text-ink-3 transition-colors hover:bg-surface-2 hover:text-ink focus-visible:shadow-ring focus-visible:outline-none disabled:cursor-default disabled:opacity-40'

/** "Đang hoạt động", or how long ago; '' when the server says nothing. */
export function activeText(p?: ChatPerson | null) {
  if (!p) return ''
  if (p.online) return 'Đang hoạt động'
  if (!p.last_seen) return ''
  const min = Math.max(1, Math.round((Date.now() - new Date(p.last_seen).getTime()) / 60000))
  return min < 60 ? `Hoạt động ${min} phút trước` : min < 1440 ? `Hoạt động ${Math.round(min / 60)} giờ trước` : min < 10080 ? `Hoạt động ${Math.round(min / 1440)} ngày trước` : ''
}
/** The green dot on a face: wrap the face in a `relative` box. */
export const OnlineDot = ({ big }: { big?: boolean }) => <span aria-label="Đang hoạt động" title="Đang hoạt động" className={cx('absolute right-0 bottom-0 rounded-full border-2 border-surface bg-[#12B76A]', big ? 'size-3.5' : 'size-3')} />

/** Three dots that take turns, in a bubble, beside the faces of who is writing. */
export function TypingRow({ people }: { people: ChatPerson[] }) {
  const names = people.map(p => p.nick || p.name.split(' ').at(-1)).join(', ')
  return <div role="status" aria-label={`${names} đang gõ`} className="mt-3 flex items-end gap-2">
    <span className="flex shrink-0 -space-x-2">{people.slice(0, 3).map(p => <Avatar key={p.code} name={initials(p.name)} seed={p.code} size={28} />)}</span>
    <span className="flex h-9 items-center gap-1 rounded-2xl border border-line bg-surface px-3.5">{[0, 1, 2].map(i => <i key={i} className="size-1.5 animate-bounce rounded-full bg-ink-3" style={{ animationDelay: `${i * 0.15}s`, animationDuration: '0.9s' }} />)}</span>
    {people.length > 1 && <small className="mb-2 text-[11.5px] text-ink-3">{names}</small>}
  </div>
}

/** Small faces of the people whose reading stopped at this message; a press says who. */
export function SeenFaces({ people, onOpen }: { people: Seen[]; onOpen?: (anchor: HTMLElement) => void }) {
  const names = people.map(p => p.name).join(', ')
  const faces = <>{people.slice(0, 5).map(p => <Avatar key={p.code} name={initials(p.name)} seed={p.code} size={18} />)}{people.length > 5 && <span className="pl-1.5 text-[11px] text-ink-3 tabular-nums">+{people.length - 5}</span>}</>
  return <p className="m-0 mt-0.5 flex justify-end pr-1">{onOpen
    ? <button type="button" aria-label={`Đã xem: ${names}`} title={`Đã xem: ${names}`} className="relative flex cursor-pointer items-center -space-x-1 rounded-full! border-0 bg-transparent p-0 after:absolute after:-inset-2 focus-visible:shadow-ring focus-visible:outline-none" onClick={e => onOpen(e.currentTarget)}>{faces}</button>
    : <span aria-label={`Đã xem: ${names}`} title={`Đã xem: ${names}`} className="flex items-center -space-x-1">{faces}</span>}</p>
}

/** The page a link leads to: picture, title, where. */
export function LinkCard({ link }: { link: Link }) {
  return <a href={link.url} target="_blank" rel="noreferrer noopener" className="block w-72 max-w-full overflow-hidden rounded-2xl border border-line bg-surface text-ink no-underline transition-colors hover:bg-surface-2">
    {link.image && <img src={link.image} alt="" loading="lazy" className="block aspect-[1.91/1] w-full object-cover" />}
    <span className="grid gap-0.5 px-3 py-2"><b className="line-clamp-2 text-[13.5px] leading-snug font-semibold">{link.title}</b>{link.description && <span className="line-clamp-2 text-[12.5px] leading-snug text-ink-2">{link.description}</span>}<small className="truncate text-[11.5px] text-ink-3 uppercase">{link.site}</small></span>
  </a>
}

const URL_AT = /(https?:\/\/[^\s<>]+[^\s<>.,;:!?)\]'"])/g
/** Where `find` stands in `text`, capitals and Vietnamese marks aside: [from, to) in the text as written. */
function spots(text: string, find: string) {
  const want = vn(find.trim()); if (want.length < 2) return []
  const at: number[] = []; let flat = ''
  for (let i = 0; i < text.length; i++) { const c = vn(text[i]); for (let k = 0; k < c.length; k++) at.push(i); flat += c }
  const out: [number, number][] = []
  for (let i = flat.indexOf(want); i >= 0; i = flat.indexOf(want, i + want.length)) out.push([at[i], at[i + want.length - 1] + 1])
  return out
}
/** Words as they are, with what is being looked for standing out. */
export function Marked({ text, find }: { text: string; find?: string }) {
  const hits = find ? spots(text, find) : []; if (!hits.length) return <>{text}</>
  const parts: ReactNode[] = []; let from = 0
  for (const [a, b] of hits) { parts.push(text.slice(from, a), <mark key={a} className="rounded-sm bg-[#FEC84B] px-px text-[#101828]">{text.slice(a, b)}</mark>); from = b }
  return <>{parts}{text.slice(from)}</>
}
/** A piece of a message: links can be pressed, found words stand out. */
export function Rich({ text, find, mine }: { text: string; find?: string; mine?: boolean }) {
  return <>{text.split(URL_AT).map((piece, i) => i % 2 ? <a key={i} href={piece} target="_blank" rel="noreferrer noopener" className={cx('underline [overflow-wrap:anywhere]', mine ? 'text-white' : 'text-primary')}><Marked text={piece} find={find} /></a> : <Marked key={i} text={piece} find={find} />)}</>
}

/** Pinned messages under the top bar: the newest, and the rest behind a count. */
export function PinBar({ pins, onJump, onUnpin }: { pins: Pin[]; onJump: (id: number) => void; onUnpin?: (id: number) => void }) {
  const [all, setAll] = useState(false), shown = all ? pins : pins.slice(0, 1)
  return <div aria-label="Tin đã ghim" role="group" className="border-b border-line bg-surface">{shown.map((p, i) => <div key={p.id} className={cx('flex items-center gap-1 pr-2 pl-4 max-md:pl-3', i > 0 && 'border-t border-line')}>
    <span className="shrink-0 text-primary"><AppIcon name="pin" size={15} /></span>
    <button type="button" title="Tới tin đã ghim" className="min-w-0 flex-1 cursor-pointer truncate rounded-sm! border-0 bg-transparent py-2 pr-1 pl-1.5 text-left text-[13px] text-ink-2 focus-visible:shadow-ring focus-visible:outline-none" onClick={() => onJump(p.id)}><b className="font-semibold text-ink">{p.name}</b> {p.text}</button>
    {i === 0 && pins.length > 1 && <button type="button" aria-expanded={all} aria-label={all ? 'Thu gọn tin ghim' : `Xem ${pins.length} tin ghim`} className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-0.5 rounded-full! border border-line bg-surface px-2 text-[12px] font-medium text-ink-2 tabular-nums hover:bg-surface-2" onClick={() => setAll(!all)}>{all ? 'Thu gọn' : `+${pins.length - 1}`}<AppIcon name={all ? 'chevronUp' : 'chevronDown'} size={13} /></button>}
    {onUnpin && <button type="button" aria-label={`Bỏ ghim tin của ${p.name}`} title="Bỏ ghim" className={small} onClick={() => onUnpin(p.id)}><AppIcon name="close" size={14} /></button>}
  </div>)}</div>
}

/** Finding words in the open conversation: what to look for, which hit of how many, older and newer. */
export function FindBar({ value, onChange, at, total, busy, onStep, onClose }: { value: string; onChange: (q: string) => void; at: number; total: number; busy: boolean; onStep: (by: number) => void; onClose: () => void }) {
  useEffect(() => { const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }; document.addEventListener('keydown', key, true); return () => document.removeEventListener('keydown', key, true) }, [onClose])
  return <div role="search" className="flex items-center gap-1 border-b border-line bg-surface py-1.5 pr-2 pl-4 max-md:pl-3">
    <span className="shrink-0 text-ink-3"><AppIcon name="search" size={16} /></span>
    <input autoFocus aria-label="Tìm trong cuộc trò chuyện" placeholder="Tìm trong cuộc trò chuyện" value={value} onChange={e => onChange(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); onStep(e.shiftKey ? -1 : 1) } }} className="h-8 min-w-0 flex-1 border-0 bg-transparent px-1.5 text-sm text-ink outline-none placeholder:text-ink-3" />
    <span aria-live="polite" className="shrink-0 px-1 text-[12.5px] text-ink-3 tabular-nums">{value.trim().length < 2 ? '' : busy ? '…' : total ? `${at + 1}/${total}` : 'Không thấy'}</span>
    <button type="button" aria-label="Kết quả cũ hơn" title="Cũ hơn" disabled={at >= total - 1} className={small} onClick={() => onStep(1)}><AppIcon name="chevronUp" size={16} /></button>
    <button type="button" aria-label="Kết quả mới hơn" title="Mới hơn" disabled={at <= 0} className={small} onClick={() => onStep(-1)}><AppIcon name="chevronDown" size={16} /></button>
    <button type="button" aria-label="Đóng tìm kiếm" title="Đóng" className={small} onClick={onClose}><AppIcon name="close" size={15} /></button>
  </div>
}
