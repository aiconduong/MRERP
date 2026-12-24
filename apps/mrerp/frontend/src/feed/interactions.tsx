import { type ReactNode, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { FeedAudienceOptions, FeedNamed, FeedPoll } from '../types'
import { AppIcon } from '../components/AppIcon'
import { STICKERS } from '../chat/api'
import { Avatar, Button } from '../ui/kit'
import { cx } from '../ui/tw'
import { LocalThumb } from './PostImages'

// Bảng tin interactions: @names, polls, comments with a photo or a sticker, who has seen an official post.
export type Person = FeedAudienceOptions['employees'][number]
const initials = (name: string) => (name || 'MR').split(' ').filter(Boolean).map((part) => part[0]).join('').slice(-2).toUpperCase()
const plain = (text: string) => text.toLocaleLowerCase('vi').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd')

/** The people picked with "@" whose name is still in the text. */
export const namedIn = (text: string, picked: Person[]) => [...new Set(picked.filter((item) => text.includes(`@${item.display_name}`)).map((item) => item.uuid))]

/** Text with every "@Họ tên" the server kept turned into a link to that person's page. */
export function RichText({ text, mentions = [], onOpenWall }: { text: string; mentions?: FeedNamed[]; onOpenWall?: (who: string) => void }) {
  if (!mentions.length) return <>{text}</>
  const names = [...mentions].sort((a, b) => b.name.length - a.name.length)
  const out: ReactNode[] = []
  let from = 0
  for (let at = text.indexOf('@'); at >= 0; at = text.indexOf('@', at + 1)) {
    const hit = names.find((item) => text.startsWith(item.name, at + 1))
    if (!hit) continue
    out.push(text.slice(from, at), <button key={at} type="button" className="cursor-pointer rounded-sm! font-semibold text-primary hover:underline" onClick={() => onOpenWall?.(hit.code)}>{hit.name}</button>)
    from = at + 1 + hit.name.length
  }
  return <>{out}{text.slice(from)}</>
}

/** A text field where "@" opens a list of colleagues. */
export function MentionField({ multiline, value, onChange, people, onPick, className, onSubmit, inputRef, ...rest }: {
  onPick: (person: Person) => void
  multiline?: boolean; value: string; onChange: (value: string) => void; people: Person[]; className?: string; onSubmit?: () => void
  inputRef?: React.RefObject<HTMLTextAreaElement | HTMLInputElement | null>; placeholder?: string; autoFocus?: boolean; rows?: number; 'aria-label': string
}) {
  const own = useRef<HTMLTextAreaElement | HTMLInputElement | null>(null)
  const ref = inputRef ?? own
  const [ask, setAsk] = useState<{ from: number; term: string } | null>(null)
  const [at, setAt] = useState(0)
  const found = ask ? people.filter((item) => plain(`${item.display_name} ${item.employee_code}`).includes(plain(ask.term))).slice(0, 5) : []
  const look = (text: string, caret: number) => {
    const m = /(?:^|\s)@([^@\n]{0,24})$/.exec(text.slice(0, caret))
    setAsk(m ? { from: caret - m[1].length - 1, term: m[1] } : null); setAt(0)
  }
  const pick = (person: Person) => {
    const caret = ref.current?.selectionStart ?? value.length
    const next = `${value.slice(0, ask!.from)}@${person.display_name} ${value.slice(caret)}`
    const end = ask!.from + person.display_name.length + 2
    onChange(next); onPick(person); setAsk(null)
    window.setTimeout(() => { ref.current?.focus(); ref.current?.setSelectionRange(end, end) }, 0)
  }
  const props = {
    ...rest, value, className, role: 'combobox', 'aria-expanded': found.length > 0, 'aria-autocomplete': 'list' as const,
    onChange: (event: React.ChangeEvent<HTMLTextAreaElement | HTMLInputElement>) => { onChange(event.target.value); look(event.target.value, event.target.selectionStart ?? event.target.value.length) },
    onBlur: () => window.setTimeout(() => setAsk(null), 150),
    onKeyDown: (event: React.KeyboardEvent) => {
      if (found.length) {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); setAt((i) => (i + (event.key === 'ArrowDown' ? 1 : -1) + found.length) % found.length); return }
        if (event.key === 'Enter' || event.key === 'Tab') { event.preventDefault(); pick(found[at]); return }
        if (event.key === 'Escape') { setAsk(null); return }
      }
      if (event.key === 'Enter' && !multiline && !event.nativeEvent.isComposing) onSubmit?.()
    },
  }
  return <div className="relative min-w-0 flex-1">
    {multiline ? <textarea {...props} ref={ref as React.RefObject<HTMLTextAreaElement>}/> : <input {...props} ref={ref as React.RefObject<HTMLInputElement>}/>}
    {found.length > 0 && <div role="listbox" aria-label="Nhắc tên" className={cx('absolute left-0 z-30 w-72 max-w-full animate-pop-in rounded-xl border border-line bg-surface p-1.5 shadow-pop', multiline ? 'top-[calc(100%+4px)]' : 'bottom-[calc(100%+6px)]')}>
      {found.map((item, i) => <button key={item.uuid} type="button" role="option" aria-selected={i === at} onMouseDown={(event) => { event.preventDefault(); pick(item) }} className={cx('flex w-full cursor-pointer items-center gap-2.5 rounded-lg! px-2 py-1.5 text-left hover:bg-surface-2', i === at && 'bg-surface-2')}>
        <Avatar name={initials(item.display_name)} seed={item.employee_code} size={30}/><span className="grid min-w-0"><b className="truncate text-[13.5px] font-semibold text-ink">{item.display_name}</b><small className="truncate text-[11.5px] text-ink-3">{item.team_name}</small></span>
      </button>)}
    </div>}
  </div>
}

/** Long posts show their first lines; "Xem thêm" opens the rest, "Thu gọn" folds it again. */
export function FoldText({ open: whole = false, children }: { open?: boolean; children: ReactNode }) {
  const box = useRef<HTMLParagraphElement>(null)
  const [long, setLong] = useState(false)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const el = box.current
    if (!el || whole) return
    const measure = () => { if (el.dataset.open !== 'true') setLong(el.scrollHeight > el.clientHeight + 2) }
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(el)
    return () => watch.disconnect()
  }, [children, whole])
  return <>
    <p ref={box} data-open={open || whole} className={cx('mt-1.5 text-[14.5px] leading-relaxed break-words whitespace-pre-wrap text-ink', !open && !whole && 'line-clamp-4')}>{children}</p>
    {long && !whole && <button type="button" aria-expanded={open} className="cursor-pointer text-[13.5px] font-semibold text-ink-3 hover:text-ink hover:underline" onClick={() => setOpen((value) => !value)}>{open ? 'Thu gọn' : 'Xem thêm'}</button>}
  </>
}

const tool = 'grid size-8 shrink-0 cursor-pointer place-items-center rounded-full! text-ink-3 transition-colors hover:bg-surface hover:text-ink focus-visible:shadow-ring focus-visible:outline-none!'
export type CommentDraft = { content: string; photo?: File; sticker?: string; mentions?: string[] }
/** One line to write a comment: @names, a photo, a sticker. A sticker is sent at once. */
export function CommentBox({ people, onSend, busy, inputRef, label = 'Viết bình luận', autoFocus, replyTo }: { people: Person[]; /** resolves to false when it was not sent: the text stays */ onSend: (draft: CommentDraft) => Promise<boolean>; replyTo?: Person; busy: boolean; inputRef?: React.RefObject<HTMLInputElement | null>; label?: string; autoFocus?: boolean }) {
  const [text, setText] = useState(replyTo ? `@${replyTo.display_name} ` : '')
  const [picked, setPicked] = useState<Person[]>(replyTo ? [replyTo] : [])
  const [photo, setPhoto] = useState<File>()
  const [stickers, setStickers] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!stickers) return
    const close = (event: MouseEvent) => { if (!box.current?.contains(event.target as Node)) setStickers(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [stickers])
  const ready = !!(text.trim() || photo)
  const send = async () => { if (!ready || busy) return; if (await onSend({ content: text.trim(), photo, mentions: namedIn(text, picked) })) { setText(''); setPhoto(undefined); setPicked([]) } }
  return <div ref={box} className="relative min-w-0 flex-1">
    {photo && <div className="mb-1.5 inline-flex h-9 items-center gap-1.5 rounded-lg bg-surface-2 pr-1 pl-2 text-[12.5px] text-ink ring-1 ring-line ring-inset"><LocalThumb file={photo}/><span className="max-w-40 truncate">{photo.name}</span><button type="button" aria-label="Bỏ ảnh" className={tool} onClick={() => setPhoto(undefined)}><AppIcon name="close" size={13}/></button></div>}
    <div className="flex items-center gap-0.5 rounded-[20px] bg-surface-2 pr-1 pl-1 ring-1 ring-line ring-inset focus-within:bg-surface focus-within:ring-primary">
      <MentionField inputRef={inputRef as React.RefObject<HTMLInputElement | null>} aria-label={label} autoFocus={autoFocus} placeholder={`${label}, @ để nhắc tên`} value={text} onChange={setText} people={people} onPick={(person) => setPicked((list) => [...list, person])} onSubmit={() => void send()} className="h-9 w-full border-0! bg-transparent! px-2.5 text-[13.5px] text-ink shadow-none! outline-none! placeholder:text-ink-3"/>
      <label className={cx(tool, 'relative')} title="Ảnh"><AppIcon name="image" size={17}/><input type="file" aria-label="Gắn ảnh" accept="image/jpeg,image/png,image/webp,image/gif" className="absolute size-px opacity-0" onChange={(event) => { setPhoto(event.target.files?.[0]); event.target.value = '' }}/></label>
      <button type="button" className={tool} title="Nhãn dán" aria-label="Nhãn dán" aria-expanded={stickers} onClick={() => setStickers((value) => !value)}><AppIcon name="sticker" size={17}/></button>
      {ready && <button type="button" className={cx(tool, 'text-primary hover:text-primary')} aria-label="Gửi" disabled={busy} onClick={() => void send()}><AppIcon name="send" size={17}/></button>}
    </div>
    {stickers && <div role="menu" aria-label="Nhãn dán" className="absolute right-0 bottom-[calc(100%+6px)] z-30 grid max-h-64 w-[min(320px,100%)] animate-pop-in grid-cols-4 gap-1 overflow-y-auto rounded-xl border border-line bg-surface p-2 shadow-pop">
      {STICKERS.map((item) => <button key={item.id} type="button" role="menuitem" title={item.label} aria-label={`Gửi nhãn dán ${item.label}`} className="cursor-pointer rounded-xl! transition-transform hover:scale-105" onClick={() => { setStickers(false); void onSend({ content: '', sticker: item.id }) }}><StickerView id={item.id} small/></button>)}
    </div>}
  </div>
}

export function StickerView({ id, small = false }: { id: string; small?: boolean }) {
  const item = STICKERS.find((sticker) => sticker.id === id)
  return <span className={cx('grid justify-items-center gap-0.5 rounded-xl', small ? 'px-1 py-1.5' : 'w-fit px-4 py-2.5')} style={{ background: `color-mix(in srgb, ${item?.tone ?? '#667085'} 13%, transparent)` }}>
    <span aria-hidden="true" className={small ? 'text-[26px] leading-8' : 'text-[42px] leading-[50px]'}>{item?.face ?? '🙂'}</span>
    <small className={cx('font-semibold whitespace-nowrap', small ? 'text-[10px]' : 'text-xs')} style={{ color: item?.tone }}>{item?.label ?? 'Nhãn dán'}</small>
  </span>
}

export type PollDraft = { options: string[]; multiple: boolean; days: number }
export function PollEditor({ value, onChange, onRemove }: { value: PollDraft; onChange: (value: PollDraft) => void; onRemove: () => void }) {
  const set = (i: number, text: string) => onChange({ ...value, options: value.options.map((item, k) => k === i ? text : item) })
  return <div className="grid animate-pop-in gap-2 rounded-xl border border-line bg-surface-2 p-3" role="group" aria-label="Bình chọn">
    <div className="flex items-center justify-between"><b className="text-[13px] font-semibold text-ink">Bình chọn</b><Button size="xs" variant="ghost" onClick={onRemove}>Bỏ</Button></div>
    {value.options.map((item, i) => <div key={i} className="flex items-center gap-1.5">
      <input aria-label={`Lựa chọn ${i + 1}`} placeholder={`Lựa chọn ${i + 1}`} maxLength={80} value={item} onChange={(event) => set(i, event.target.value)} className="h-9 min-w-0 flex-1 rounded-lg! border border-line-2! bg-surface px-3 text-[13.5px] text-ink outline-none! placeholder:text-ink-3 focus:border-primary!"/>
      {value.options.length > 2 && <button type="button" aria-label={`Bỏ lựa chọn ${i + 1}`} className={tool} onClick={() => onChange({ ...value, options: value.options.filter((_, k) => k !== i) })}><AppIcon name="close" size={14}/></button>}
    </div>)}
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[13px] text-ink-2">
      {value.options.length < 6 && <Button size="xs" icon="plus" onClick={() => onChange({ ...value, options: [...value.options, ''] })}>Thêm lựa chọn</Button>}
      <label className="inline-flex cursor-pointer items-center gap-1.5"><input type="checkbox" className="size-[15px] accent-primary" checked={value.multiple} onChange={(event) => onChange({ ...value, multiple: event.target.checked })}/>Chọn nhiều</label>
      <label className="ml-auto inline-flex items-center gap-1.5">Kết thúc sau<select aria-label="Kết thúc sau" className="h-8 rounded-lg! border border-line-2! bg-surface px-2 text-[13px]" value={value.days} onChange={(event) => onChange({ ...value, days: Number(event.target.value) })}><option value={1}>1 ngày</option><option value={3}>3 ngày</option><option value={7}>7 ngày</option></select></label>
    </div>
  </div>
}

export function PollView({ poll, busy, onVote }: { poll: FeedPoll; busy: boolean; onVote: (option: string) => void }) {
  const ended = new Date(poll.closes_at).getTime() <= Date.now()
  const voted = poll.options.some((item) => item.mine)
  const show = voted || ended
  const best = Math.max(...poll.options.map((item) => item.votes))
  const hours = Math.max(1, Math.round((new Date(poll.closes_at).getTime() - Date.now()) / 3600000))
  return <div className="mt-3 grid max-w-[600px] gap-1.5" role="group" aria-label="Bình chọn">
    {poll.options.map((item) => {
      const share = poll.voters ? Math.round(item.votes / poll.voters * 100) : 0
      return <button key={item.uuid} type="button" aria-pressed={item.mine} disabled={busy || ended} onClick={() => onVote(item.uuid)} className={cx('relative flex min-h-10 w-full items-center gap-2 overflow-hidden rounded-xl! border px-3.5 py-2 text-left text-[14px] transition-colors enabled:cursor-pointer enabled:hover:border-primary focus-visible:shadow-ring focus-visible:outline-none!', item.mine ? 'border-primary' : 'border-line-2')}>
        {show && <span aria-hidden="true" className={cx('absolute inset-y-0 left-0 transition-[width] duration-500', item.mine ? 'bg-primary/15' : 'bg-surface-2')} style={{ width: `${share}%` }}/>}
        <span className={cx('relative min-w-0 flex-1 break-words text-ink', show && item.votes === best && 'font-semibold')}>{item.text}</span>
        {item.mine && <span className="relative text-primary"><AppIcon name="check" size={16}/></span>}
        {show && <span className="relative w-10 text-right text-[13px] font-semibold text-ink-2 tabular-nums">{share}%</span>}
      </button>
    })}
    <small className="text-[12.5px] text-ink-3 tabular-nums">{poll.voters} người chọn · {ended ? 'Đã kết thúc' : hours < 48 ? `còn ${hours} giờ` : `còn ${Math.round(hours / 24)} ngày`}{poll.multiple && ' · chọn nhiều'}</small>
  </div>
}

/** HR and CEO see who has and has not opened an official post. */
export function SeenPeople({ load, onClose, onRemind }: { load: () => Promise<{ seen: Person[]; waiting: Person[] }>; onClose: () => void; onRemind: () => Promise<unknown> }) {
  const [data, setData] = useState<{ seen: Person[]; waiting: Person[] } | null>(null)
  const [side, setSide] = useState<'seen' | 'waiting'>('waiting')
  const [reminded, setReminded] = useState(false)
  const [error, setError] = useState('')
  const loader = useRef(load)
  const dismiss = useRef(onClose)
  dismiss.current = onClose
  useEffect(() => {
    loader.current().then(setData, (reason) => setError(reason instanceof Error ? reason.message : 'Không tải được danh sách.'))
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') dismiss.current() }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [])
  const tab = 'h-8 cursor-pointer rounded-full! px-3 text-[13px] font-semibold text-ink-2 tabular-nums hover:bg-surface-2 aria-pressed:bg-primary-transparent aria-pressed:text-primary'
  return createPortal(<div className="tw fixed inset-0 z-[1000] grid place-items-center bg-ink/40 p-4 max-sm:items-end" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <div role="dialog" aria-modal="true" aria-label="Người đã xem" className="flex max-h-[min(560px,80vh)] w-full max-w-[420px] animate-pop-in flex-col rounded-2xl border border-line bg-surface text-ink shadow-pop">
      <header className="flex items-center gap-1 border-b border-line p-2.5">
        <button type="button" className={tab} aria-pressed={side === 'waiting'} onClick={() => setSide('waiting')}>Chưa xem {data?.waiting.length ?? ''}</button>
        <button type="button" className={tab} aria-pressed={side === 'seen'} onClick={() => setSide('seen')}>Đã xem {data?.seen.length ?? ''}</button>
        <Button variant="ghost" size="sm" square icon="close" aria-label="Đóng" className="ml-auto" onClick={onClose}/>
      </header>
      {error && <p role="alert" className="px-4 pt-3 text-sm text-danger">{error}</p>}
      <ul className="m-0 grid min-h-24 flex-1 list-none content-start overflow-y-auto p-2">{data?.[side].map((item) => <li key={item.uuid} className="flex items-center gap-3 rounded-lg px-2 py-1.5"><Avatar name={initials(item.display_name)} seed={item.employee_code} size={34}/><span className="grid min-w-0 leading-tight"><b className="truncate text-sm font-semibold">{item.display_name}</b><small className="truncate text-xs text-ink-3">{item.team_name}</small></span></li>)}</ul>
      {side === 'waiting' && !!data?.waiting.length && <footer className="border-t border-line p-2.5"><Button variant="primary" size="sm" className="w-full" disabled={reminded} onClick={() => void onRemind().then(() => { setReminded(true); setError('') }, (reason) => setError(reason instanceof Error ? reason.message : 'Không nhắc được.'))}>{reminded ? 'Đã nhắc' : `Nhắc ${data.waiting.length} người`}</Button></footer>}
    </div>
  </div>, document.body)
}

/** Photo on the left, the post and its comments on the right; one column on a phone. */
export function PhotoWithThread({ images, start, children, onClose }: { images: { uuid: string; original_name: string; download_url: string }[]; start: number; children: ReactNode; onClose: () => void }) {
  const [at, setAt] = useState(start)
  const n = images.length
  const dismiss = useRef(onClose)
  dismiss.current = onClose
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') dismiss.current()
      if (event.target instanceof HTMLInputElement) return
      if (event.key === 'ArrowRight') setAt((i) => (i + 1) % n); else if (event.key === 'ArrowLeft') setAt((i) => (i - 1 + n) % n)
    }
    const before = document.body.style.overflow
    document.body.style.overflow = 'hidden'; window.addEventListener('keydown', key)
    return () => { document.body.style.overflow = before; window.removeEventListener('keydown', key) }
  }, [n])
  const round = 'grid size-10 cursor-pointer place-items-center rounded-full! bg-black/45 text-white transition-colors hover:bg-black/70'
  const file = images[at]
  return createPortal(<div role="dialog" aria-modal="true" aria-label={`Ảnh ${at + 1}/${n}`} className="tw fixed inset-0 z-[900] grid grid-cols-[minmax(0,1fr)_400px] bg-black max-[900px]:grid-cols-[minmax(0,1fr)] max-[900px]:grid-rows-[45dvh_minmax(0,1fr)]">
    <div className="relative grid min-h-0 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] place-items-center overflow-hidden p-4 max-[900px]:p-0" onClick={onClose}>
      <img src={file.download_url} alt={file.original_name} className="max-h-full max-w-full object-contain" onClick={(event) => event.stopPropagation()}/>
      <div className="absolute top-3 left-3 flex gap-2" onClick={(event) => event.stopPropagation()}><button type="button" className={round} aria-label="Đóng" autoFocus onClick={onClose}><AppIcon name="close" size={18}/></button><a href={file.download_url} download={file.original_name} className={round} aria-label="Tải ảnh về"><AppIcon name="download" size={18}/></a></div>
      {n > 1 && <><button type="button" aria-label="Ảnh trước" className={cx(round, 'absolute top-1/2 left-3 -translate-y-1/2')} onClick={(event) => { event.stopPropagation(); setAt((at - 1 + n) % n) }}><AppIcon name="chevronLeft" size={20}/></button>
        <button type="button" aria-label="Ảnh sau" className={cx(round, 'absolute top-1/2 right-3 -translate-y-1/2')} onClick={(event) => { event.stopPropagation(); setAt((at + 1) % n) }}><AppIcon name="chevronRight" size={20}/></button></>}
    </div>
    <aside className="min-h-0 min-w-0 overflow-x-hidden overflow-y-auto bg-surface" aria-label="Bài viết và bình luận">{children}</aside>
  </div>, document.body)
}
