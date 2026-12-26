// Tin nhắn (ADR-0194): conversations on the left, the open one on the right; a phone shows one at a time.
// ADR-0196: each message has a menu (feelings, reply, forward, copy, recall, delete on my side); stickers sit beside the paperclip.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Session } from '../types'
import { AppIcon } from '../components/AppIcon'
import { Avatar, Button, EmptyState, SearchField, Skeleton, toast } from '../ui/kit'
import { cx } from '../ui/tw'
import { INP, Modal, ModalHeader, useConfirm, vnIncludes } from '../taskboard/shared'
import { menuItem, popover } from '../settings/ui'
import { ConversationSettings } from './ConversationSettings'
import { PeoplePicker } from './PeoplePicker'
import { PhotoViewer, type Photo } from './PhotoViewer'
import { SharedItems } from './SharedItems'
import { Face, initials, lookStyle } from './looks'
import { LABELS, TAG_ALL, MAX_FILE, MAX_FILES, MAX_FORWARD, MAX_SEND, REACTIONS, chatApi, shrink, watch, type ChatMember, type ChatMessage, type ChatPerson, type Conversation, type Draft, type Found, type Quick, type Seen, type Thread } from './api'
import { Stories, VanishPicker, vanishText } from './fade'
import { AwayTag, LabelTag, Media, PollCard, PollMaker, QuickManager, Reminders, SavedList, TaskFromMessage, VoiceBar, awayText, quickAsk } from './more'
import { FindBar, LinkCard, Marked, OnlineDot, PinBar, Rich, SeenFaces, TypingRow, activeText } from './live'
import { HoldMenu, TouchRow, isTouch, type MessageAction } from './touch'
import { EmojiPicker, onlyFaces } from './emoji'
import { Sticker, StickerHints, StickerPicker, stickerLabel, suggestStickers } from './stickers'

type Filter = 'direct' | 'unread' | 'group' | 'hidden'
const FILTERS: [Filter, string][] = [['direct', 'Cá nhân'], ['unread', 'Chưa đọc'], ['group', 'Nhóm'], ['hidden', 'Đã ẩn']]
const day = (iso: string) => new Date(iso).toLocaleDateString('sv')
const clock = (iso: string) => new Date(iso).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
const dayLabel = (iso: string) => { const d = day(iso), now = Date.now(); return d === day(new Date(now).toISOString()) ? 'Hôm nay' : d === day(new Date(now - 864e5).toISOString()) ? 'Hôm qua' : new Date(iso).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' }) }
const short = (iso: string) => day(iso) === day(new Date().toISOString()) ? clock(iso) : dayLabel(iso)
const sizeText = (n: number) => n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`
const iconButton = 'grid size-9 shrink-0 cursor-pointer place-items-center rounded-lg! border-0 bg-transparent text-ink-3 transition-colors hover:bg-surface-2 hover:text-ink focus-visible:shadow-ring focus-visible:outline-none'

/** Private to one person or between two: what the "Cá nhân" tab holds. */
const personal = (c: Conversation) => c.kind === 'direct' || c.kind === 'cloud'
const canRecord = () => typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia
const gist = (m: ChatMessage) => m.sticker ? `Nhãn dán ${stickerLabel(m.sticker)}`.trim() : m.text || 'Tệp đính kèm'

/** One photo keeps its shape; several make a grid of squares. */
function Photos({ files, onOpen }: { files: ChatMessage['files']; onOpen: (url: string) => void }) {
  const photos = files.filter(f => f.kind === 'image' && !f.expired), one = photos.length === 1
  if (!photos.length) return null
  // The cap is a length, not a share of the row: with a percentage the row is laid out as wide as the photo really is, and its buttons stand far away.
  return <div className={one ? 'w-fit max-w-80' : cx('grid w-80 max-w-full gap-1 overflow-hidden rounded-2xl', photos.length === 2 || photos.length === 4 ? 'grid-cols-2' : 'grid-cols-3')}>{photos.map(f => <button key={f.url} type="button" aria-label={`Xem ảnh ${f.name}`} onClick={() => onOpen(f.url)}
    className={cx('block max-w-full cursor-zoom-in overflow-hidden border-0 bg-transparent p-0 focus-visible:shadow-ring focus-visible:outline-none', one ? 'rounded-2xl!' : 'aspect-square rounded-none!')}><img src={f.url} alt={f.name} loading="lazy" className={one ? 'block h-auto max-h-80 w-auto max-w-full min-w-16 rounded-2xl object-cover' : 'block size-full object-cover'} /></button>)}</div>
}

/** A small box that stays beside the button that opened it, above or below, wherever there is room; it follows that
 * button when the list scrolls and goes away once the button is off the list or gone. */
function Floating({ anchor, onClose, label, className, children }: { anchor: HTMLElement; onClose: () => void; label: string; className?: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState<{ left: number; top: number } | null>(null)
  const place = useCallback(() => {
    if (!box.current) return
    const a = anchor.getBoundingClientRect(), b = box.current.getBoundingClientRect(), list = anchor.closest('[role=log],[data-chat-list]')?.getBoundingClientRect(), gap = 6
    if (!anchor.isConnected || (list && (a.bottom < list.top || a.top > list.bottom))) { onClose(); return }
    const top = a.bottom + gap + b.height <= innerHeight - 8 ? a.bottom + gap : Math.max(8, a.top - gap - b.height)
    setAt({ top, left: Math.min(Math.max(8, a.left + a.width / 2 - b.width / 2), innerWidth - b.width - 8) })
  }, [anchor, onClose])
  useLayoutEffect(place, [place])
  useEffect(() => {
    const away = (e: Event) => { if (!box.current?.contains(e.target as Node) && !anchor.contains(e.target as Node)) onClose() }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); anchor.focus() } }
    const moved = (e: Event) => { if (!box.current?.contains(e.target as Node)) place() }
    document.addEventListener('pointerdown', away); document.addEventListener('keydown', key); window.addEventListener('resize', place); document.addEventListener('scroll', moved, true)
    box.current?.querySelector<HTMLElement>('button')?.focus({ preventScroll: true })
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', key); window.removeEventListener('resize', place); document.removeEventListener('scroll', moved, true) }
  }, [anchor, onClose, place])
  return <div ref={box} role="menu" aria-label={label} className={cx(popover, 'fixed! z-[105]!', className)} style={at ? at : { left: 0, top: 0, visibility: 'hidden' }}>{children}</div>
}

const ALL_TYPED = /(^|[\s(])@(?:all|tất cả)(?![\p{L}\p{N}_])/giu

/** The text, with the people it names standing out (me the most). */
function Named({ m, onWall, find }: { m: ChatMessage; onWall?: (code: string) => void; find?: string }) {
  if (!m.mentions.length) return <Rich text={m.text} find={find} mine={m.mine} />
  const names = [...m.mentions].sort((a, b) => b.name.length - a.name.length)
  const parts: ReactNode[] = []
  let rest = m.text
  while (rest) {
    const next = names.map(p => ({ p, at: rest.indexOf(`@${p.name}`) })).filter(x => x.at >= 0).sort((a, b) => a.at - b.at || b.p.name.length - a.p.name.length)[0]
    if (!next) { parts.push(<Rich key={`t${parts.length}`} text={rest} find={find} mine={m.mine} />); break }
    const { code, name, me } = next.p, wall = onWall && code !== TAG_ALL.code
    const tone = cx('rounded px-0.5 font-semibold', m.mine ? 'bg-white/20' : me ? 'bg-[#FEF0C7] text-[#7A2E0E]' : 'bg-primary-transparent text-primary')
    parts.push(<Rich key={`t${parts.length}`} text={rest.slice(0, next.at)} find={find} mine={m.mine} />, wall ? <b key={parts.length} data-me={me || undefined} role="link" tabIndex={0} title="Xem trang cá nhân" className={cx(tone, 'cursor-pointer hover:underline')} onClick={() => onWall(code)} onKeyDown={e => { if (e.key === 'Enter') onWall(code) }}>@{name}</b> : <b key={parts.length} data-me={me || undefined} className={tone}>@{name}</b>)
    rest = rest.slice(next.at + next.p.name.length + 1)
  }
  return <>{parts}</>
}

/** Where the person was when they left for a colleague's page: the conversation and the words not sent yet. */
export type ChatPlace = { id: string; text: string; named: ChatPerson[] }

export function ChatWorkspace({ session, openWith, back, onOpenWall }: { session: Session; openWith?: { code: string; at: number } | null; back?: ChatPlace | null; onOpenWall?: (who: string, from: ChatPlace) => void }) {
  const [list, setList] = useState<Conversation[] | null>(null)
  const [openId, setOpenId] = useState(back?.id ?? '')
  const [thread, setThread] = useState<Thread | null>(null)
  const [filter, setFilter] = useState<Filter>('direct')
  const [search, setSearch] = useState('')
  const [text, setText] = useState(back?.text ?? '')
  const [files, setFiles] = useState<Draft[]>([])
  const [older, setOlder] = useState<{ messages: ChatMessage[]; more: boolean } | null>(null)
  const [configuring, setConfiguring] = useState(false)
  const [sharedOpen, setSharedOpen] = useState(false)
  const [photo, setPhoto] = useState('')
  // Naming people with @: who can be named here, who was, and the piece being typed.
  const [roster, setRoster] = useState<{ id: string; people: ChatMember[] } | null>(null)
  const [named, setNamed] = useState<ChatPerson[]>(back?.named ?? [])
  const [tag, setTag] = useState<{ from: number; query: string; index: number } | null>(null)
  const [sending, setSending] = useState(false)
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null)
  const [creating, setCreating] = useState(false)
  const [menu, setMenu] = useState<{ m: ChatMessage; anchor: HTMLElement; held?: DOMRect } | null>(null)
  const [attaching, setAttaching] = useState<HTMLElement | null>(null)
  const [emoji, setEmoji] = useState<HTMLElement | null>(null), closeEmoji = useCallback(() => setEmoji(null), [])
  const [faceMenu, setFaceMenu] = useState<{ p: ChatPerson; anchor: HTMLElement } | null>(null)
  const [rowMenu, setRowMenu] = useState<{ id: string; anchor: HTMLElement } | null>(null)
  const [stickers, setStickers] = useState<HTMLElement | null>(null)
  const hint = suggestStickers(text), [hushed, setHushed] = useState('') // the suggestions the person closed
  const [forwarding, setForwarding] = useState<ChatMessage | null>(null)
  // Đợt 2: polls, reminders, ready-made answers, saved messages, a voice message being recorded, my labels.
  const [tool, setTool] = useState<'poll' | 'remind' | 'quick' | 'saved' | 'vanish' | null>(null)
  const [adding, setAdding] = useState<HTMLElement | null>(null), closeAdding = useCallback(() => setAdding(null), [])
  const [quick, setQuick] = useState<Quick[] | null>(null), [quickAt, setQuickAt] = useState(0)
  const [voice, setVoice] = useState(false)
  const [tasking, setTasking] = useState<ChatMessage | null>(null)
  const [labelOn, setLabelOn] = useState('')
  // Đợt 1: finding words (in this conversation and in all of them), the message a jump lands on, who has read.
  const [finding, setFinding] = useState<{ q: string; hits: Found[]; at: number; busy: boolean } | null>(null)
  const [found, setFound] = useState<Found[]>([])
  const [flash, setFlash] = useState(0)
  const [seenOf, setSeenOf] = useState<{ people: Seen[]; anchor: HTMLElement } | null>(null), closeSeen = useCallback(() => setSeenOf(null), [])
  const log = useRef<HTMLDivElement>(null), typed = useRef(0), fetched = useRef(0)
  const [confirm, confirmDialog] = useConfirm()
  const closeMenu = useCallback(() => setMenu(null), []), closeStickers = useCallback(() => setStickers(null), []), closeRowMenu = useCallback(() => setRowMenu(null), []), closeFaceMenu = useCallback(() => setFaceMenu(null), []), closeAttach = useCallback(() => setAttaching(null), [])
  const end = useRef<HTMLDivElement>(null), input = useRef<HTMLTextAreaElement>(null), picker = useRef<HTMLInputElement>(null), seen = useRef(0)
  const open = list?.find(c => c.id === openId) ?? null
  const toWall = onOpenWall && ((code: string) => onOpenWall(code, { id: openId, text, named }))

  const [refused, setRefused] = useState('')
  // A refusal (Administrator login, "xem với tư cách") is final: say why and stop asking. A network hiccup is tried again.
  const loadList = useCallback(() => chatApi.conversations().then(setList).catch((e: Error & { status?: number }) => { if (e.status === 403) setRefused(e.message) }), [])
  const loadThread = useCallback((id: string) => chatApi.thread(id).then(t => setThread(t)).catch(() => undefined), [])
  useEffect(() => { void loadList() }, [loadList])
  useEffect(() => { if (!refused) chatApi.quick().then(all => setQuick(Array.isArray(all) ? all : [])).catch(() => setQuick([])) }, [refused])
  useEffect(() => refused ? undefined : watch(() => { void loadList() }), [loadList, refused])
  // The list says when a conversation changed (new message, recall): only then is the open one read again.
  const stamp = open?.stamp
  useEffect(() => { if (openId) void loadThread(openId) }, [openId, stamp, loadThread])
  useEffect(() => { // new messages of the open conversation: scroll down and mark as read
    const last = thread?.messages.at(-1)?.id ?? 0
    if (!openId || !thread || last === seen.current) return
    seen.current = last; end.current?.scrollIntoView({ block: 'end' })
    if (open?.unread) void chatApi.read(openId).then(loadList).catch(() => undefined)
  }, [thread, openId, loadList, open?.unread])

  // ADR-0195: "Nhắn tin" on a wall opens the private conversation with that person (made on first use).
  const asked = openWith ? `${openWith.code}:${openWith.at}` : ''
  const answered = useRef('')
  useEffect(() => {
    if (!openWith || answered.current === asked) return
    answered.current = asked // one request per press, also when React runs the effect twice
    chatApi.open([openWith.code], '').then(async c => { await loadList(); pick(c.id) }).catch(e => toast(e instanceof Error ? e.message : 'Không mở được cuộc trò chuyện.', 'danger'))
  }, [asked]) // eslint-disable-line react-hooks/exhaustive-deps
  // Phone (user 24/12/2026): an open conversation takes the whole screen (the shell hides its bars), stays above the
  // keyboard, and the phone's Back closes it instead of leaving the app.
  const opened = !!openId
  useEffect(() => {
    if (!opened || !window.matchMedia('(max-width: 767.98px)').matches) return
    const root = document.documentElement, view = window.visualViewport
    const fit = () => { root.style.setProperty('--vvh', `${view?.height ?? window.innerHeight}px`); root.style.setProperty('--vvt', `${view?.offsetTop ?? 0}px`) }
    const back = () => setOpenId('')
    root.classList.add('dx-focus'); fit()
    if (!window.history.state?.chat) window.history.pushState({ ...window.history.state, chat: true }, '')
    view?.addEventListener('resize', fit); view?.addEventListener('scroll', fit); window.addEventListener('popstate', back)
    return () => { root.classList.remove('dx-focus'); root.style.removeProperty('--vvh'); root.style.removeProperty('--vvt'); view?.removeEventListener('resize', fit); view?.removeEventListener('scroll', fit); window.removeEventListener('popstate', back) }
  }, [opened])
  function pick(id: string) { if (id === openId) return; setMenu(null); setEmoji(null); setStickers(null); setOpenId(id); setThread(null); setOlder(null); setReplyTo(null); setText(''); setNamed([]); setTag(null); setConfiguring(false); setSharedOpen(false); setPhoto(''); setFinding(null); setSeenOf(null); setVoice(false); setAdding(null); setTool(null); dropFiles(files); seen.current = 0; setTimeout(() => input.current?.focus(), 50) }
  /** Like Messenger on a phone: a face in a group asks what to do; on a computer it opens the page. */
  function onFace(p: ChatPerson, anchor: HTMLElement) {
    if (open?.kind !== 'direct' && window.matchMedia('(max-width: 767.98px)').matches) setFaceMenu(was => was?.anchor === anchor ? null : { p, anchor })
    else toWall?.(p.code)
  }
  const onTop = () => { if (open?.peer) toWall?.(open.peer.code); else setConfiguring(true) }
  const writeTo = (p: ChatPerson) => { setFaceMenu(null); chatApi.open([p.code], '').then(async c => { await loadList(); pick(c.id) }).catch(e => toast(e instanceof Error ? e.message : 'Không mở được cuộc trò chuyện.', 'danger')) }
  // A wide screen opens the newest conversation by itself; a phone shows the list first.
  useEffect(() => { const seen = list?.filter(c => !c.hidden), first = seen?.find(c => c.kind === 'direct') ?? seen?.[0]; if (!openId && !openWith && first && window.matchMedia('(min-width: 768px)').matches) pick(first.id) })
  async function send() {
    // "@all" typed straight on means the same as picking "Tất cả" from the list.
    const all = !!open?.can_tag_all && text.search(ALL_TYPED) >= 0, body = (all ? text.replace(ALL_TYPED, `$1@${TAG_ALL.name}`) : text).trim()
    if (!open || sending || (!body && !files.length)) return
    setSending(true)
    try {
      await chatApi.send(open.id, { text: body, reply_to: replyTo?.id ?? null, files: files.map(f => f.file), mentions: [...new Set([...all ? [TAG_ALL.code] : [], ...named.filter(p => body.includes(`@${p.name}`)).map(p => p.code)])] })
      setText(''); setNamed([]); setTag(null); dropFiles(files); setReplyTo(null)
      await loadThread(open.id); void loadList()
    } catch (e) { toast(e instanceof Error ? e.message : 'Không gửi được tin.', 'danger') }
    setSending(false); input.current?.focus()
  }
  function dropFiles(gone: Draft[]) { gone.forEach(f => URL.revokeObjectURL(f.url)); setFiles(all => all.filter(f => !gone.includes(f))) }
  async function attach(chosen: Iterable<File> | null) {
    const next = await Promise.all([...(chosen ?? [])].map(shrink))
    if (picker.current) picker.current.value = ''
    if (next.some(f => f.size > MAX_FILE)) { toast('Mỗi tệp tối đa 25 MB.', 'danger'); return }
    if ([...files, ...next].reduce((sum, f) => sum + f.size, 0) > MAX_SEND) { toast('Một tin gửi tối đa 28 MB.', 'danger'); return }
    if (files.length + next.length > MAX_FILES) { toast(`Mỗi tin tối đa ${MAX_FILES} tệp.`, 'danger'); return }
    setFiles(all => [...all, ...next.map(file => ({ file, name: file.name, kind: file.type.startsWith('image/') ? 'image' as const : file.type.startsWith('audio/') ? 'audio' as const : file.type.startsWith('video/') ? 'video' as const : 'file' as const, url: URL.createObjectURL(file), size: file.size }))])
  }
  /** On a phone the box to write takes no picture from its own "Dán", so the clipboard is read here. */
  async function pastePhoto() {
    setAttaching(null)
    try {
      const found = await Promise.all((await navigator.clipboard.read()).flatMap(x => { const type = x.types.find(t => t.startsWith('image/')); return type ? [x.getType(type).then(b => new File([b], `anh-dan.${type.slice(6).replace('jpeg', 'jpg')}`, { type }))] : [] }))
      if (found.length) await attach(found); else toast('Chưa có ảnh nào được sao chép.', 'danger')
    } catch { toast('Điện thoại không cho đọc ảnh đã chép.', 'danger') }
  }
  async function loadOlder() {
    const first = (older?.messages ?? thread?.messages)?.[0]
    if (!open || !first) return
    const page = await chatApi.thread(open.id, first.id).catch(() => null)
    if (page) setOlder(was => ({ messages: [...page.messages, ...(was?.messages ?? [])], more: page.has_more }))
  }
  function write(value: string, caret: number) {
    if (!suggestStickers(value).ids.length) setHushed('')
    setText(value)
    if (open && value.trim() && Date.now() - typed.current > 2500) { typed.current = Date.now(); chatApi.typing(open.id).catch(() => undefined) } // "I am writing", said now and then
    const at = /(?:^|[\s(])@([^\n@]{0,40})$/.exec(value.slice(0, caret))
    if (!open || !at || named.some(p => at[1].startsWith(p.name))) { setTag(null); return }
    setTag({ from: caret - at[1].length - 1, query: at[1], index: 0 })
    if (roster?.id !== open.id) { const id = open.id; chatApi.members(id).then(people => setRoster({ id, people })).catch(() => undefined) }
  }
  /** A face goes in where the writing stopped; on a phone the keyboard stays away while choosing. */
  function addFace(face: string) {
    const from = input.current?.selectionStart ?? text.length, to = input.current?.selectionEnd ?? from
    write(text.slice(0, from) + face + text.slice(to), from + face.length)
    requestAnimationFrame(() => { if (!isTouch()) input.current?.focus(); input.current?.setSelectionRange(from + face.length, from + face.length) })
  }
  const everyone = tag && open?.can_tag_all && vnIncludes(`${TAG_ALL.name} all`, tag.query) ? [{ ...TAG_ALL, title: `Nhắc cả nhóm · ${open.members_count} người` }] : []
  const choices: ChatPerson[] = tag && open && roster?.id === open.id ? [...everyone, ...roster.people.filter(p => p.code !== session.employee_code && vnIncludes(`${p.name} ${p.code}`, tag.query)).slice(0, 6)] : []
  const asking = quickAsk(text), offers = asking !== null && quick ? quick.filter(q => q.shortcut.startsWith(asking)).slice(0, 6) : []
  const takeQuick = (q: Quick) => { setText(q.text); setQuickAt(0); requestAnimationFrame(() => { input.current?.focus(); input.current?.setSelectionRange(q.text.length, q.text.length) }) }
  const hints = open && !files.length && !stickers && !(tag && choices.length) && !offers.length && hint.ids.join() !== hushed ? hint.ids : []
  function name(p: ChatPerson) {
    if (!tag) return
    const next = `${text.slice(0, tag.from)}@${p.name} `, caret = next.length
    setText(next + text.slice(tag.from + 1 + tag.query.length)); setNamed(all => all.some(x => x.code === p.code) ? all : [...all, p]); setTag(null)
    requestAnimationFrame(() => { input.current?.focus(); input.current?.setSelectionRange(caret, caret) })
  }
  const fail = (e: unknown, text: string) => toast(e instanceof Error ? e.message : text, 'danger')
  /** One message changed or went away: the pages already on screen are corrected without reading them again. */
  function patch(id: number, next: ChatMessage | null) {
    const fix = (all: ChatMessage[]) => next ? all.map(x => x.id === id ? next : x) : all.filter(x => x.id !== id)
    setThread(t => t && { ...t, messages: fix(t.messages) }); setOlder(o => o && { ...o, messages: fix(o.messages) })
  }
  async function recall(m: ChatMessage) {
    if (!open || !(await confirm('Thu hồi tin này với mọi người?', { confirmLabel: 'Thu hồi', danger: true }))) return
    await chatApi.recall(open.id, m.id).then(x => patch(m.id, x)).catch(e => fail(e, 'Không thu hồi được.')); void loadList()
  }
  async function react(m: ChatMessage, emoji: string) { if (open) await chatApi.react(open.id, m.id, emoji).then(x => patch(m.id, x)).catch(e => fail(e, 'Không thả được cảm xúc.')) }
  async function hide(m: ChatMessage) {
    if (!open || !(await confirm('Xóa tin này ở phía bạn? Người khác vẫn thấy.', { confirmLabel: 'Xóa', danger: true }))) return
    await chatApi.hide(open.id, m.id).then(() => { patch(m.id, null); if (replyTo?.id === m.id) setReplyTo(null) }).catch(e => fail(e, 'Không xóa được.')); void loadList()
  }
  async function copy(m: ChatMessage) { try { await navigator.clipboard.writeText(m.text); toast('Đã sao chép') } catch { toast('Trình duyệt không cho sao chép.', 'danger') } }
  async function copyPhoto(m: ChatMessage) {
    const url = m.files.find(f => f.kind === 'image' && !f.expired)!.url
    // Only PNG can be put on the clipboard; the promise goes in at once because Safari wants that within the press.
    const png = async () => { const bits = await createImageBitmap(await (await fetch(url)).blob()), c = document.createElement('canvas'); c.width = bits.width; c.height = bits.height; c.getContext('2d')!.drawImage(bits, 0, 0); return new Promise<Blob>((ok, no) => c.toBlob(b => b ? ok(b) : no(new Error()), 'image/png')) }
    try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': png() })]); toast('Đã sao chép ảnh') } catch { toast('Trình duyệt không cho sao chép ảnh.', 'danger') }
  }
  async function pin(m: ChatMessage) { if (open) await chatApi.pin(open.id, m.id, !m.pinned).then(x => { patch(m.id, x); toast(x.pinned ? 'Đã ghim' : 'Đã bỏ ghim') }).catch(e => fail(e, 'Không ghim được.')); void loadList() }
  async function unpin(id: number) { if (open) await chatApi.pin(open.id, id, false).then(x => patch(id, x)).catch(e => fail(e, 'Không bỏ ghim được.')); void loadList() }
  async function save(m: ChatMessage) { if (open) await chatApi.save(open.id, m.id, !m.saved).then(x => { patch(m.id, x); toast(x.saved ? 'Đã lưu tin' : 'Đã bỏ lưu') }).catch(e => fail(e, 'Không lưu được.')) }
  async function vote(m: ChatMessage, options: number[]) { if (open) await chatApi.vote(open.id, m.id, options).then(x => patch(m.id, x)).catch(e => fail(e, 'Không chọn được.')) }
  async function closePoll(m: ChatMessage) { if (open && await confirm('Khóa bình chọn này? Sau đó không ai chọn được nữa.', { confirmLabel: 'Khóa' })) await chatApi.closePoll(open.id, m.id).then(x => patch(m.id, x)).catch(e => fail(e, 'Không khóa được.')) }
  async function sendVoice(file: File) {
    if (!open) return
    try { await chatApi.send(open.id, { text: '', reply_to: replyTo?.id ?? null, files: [file], mentions: [] }); setReplyTo(null); await loadThread(open.id); void loadList() } catch (e) { fail(e, 'Không gửi được tin thoại.') }
  }
  const onTopRow = (c: Conversation) => void chatApi.top(c.id, !c.top).then(() => { toast(c.top ? 'Đã bỏ ghim' : 'Đã ghim lên đầu'); return loadList() }).catch(e => fail(e, 'Không ghim được.'))
  const onLabel = (c: Conversation, key: string) => void chatApi.label(c.id, c.label === key ? '' : key).then(loadList).catch(e => fail(e, 'Không gắn được nhãn.'))
  function step(by: number) { if (!finding?.hits.length) return; const at = Math.min(Math.max(0, finding.at + by), finding.hits.length - 1); setFinding({ ...finding, at }); setFlash(finding.hits[at].id) }
  /** From a suggestion: the picture replaces the word that called it; a longer message stays to be sent. */
  async function sendHint(id: string) { const whole = hint.whole; if (await sendSticker(id)) { if (whole) { setText(''); setNamed([]) } else setHushed(hint.ids.join()) } input.current?.focus() }
  async function sendSticker(id: string) {
    if (!open || sending) return false
    let sent = false
    setStickers(null); setSending(true)
    try { await chatApi.sticker(open.id, id, replyTo?.id ?? null); sent = true; setReplyTo(null); await loadThread(open.id); void loadList() } catch (e) { fail(e, 'Không gửi được nhãn dán.') }
    setSending(false)
    return sent
  }
  const act = (run: (m: ChatMessage) => void) => () => { const m = menu?.m; setMenu(null); if (m) run(m) }
  async function mute(c: Conversation) { await chatApi.mute(c.id, !c.muted).then(() => toast(c.muted ? 'Đã bật thông báo' : 'Đã tắt thông báo')).catch(e => fail(e, 'Không đổi được thông báo.')); void loadList() }
  /** Out of the list: leave the conversation first, so a wide screen opens the next one. */
  async function away(c: Conversation, work: () => Promise<unknown>, done: string) {
    try { await work(); toast(done) } catch (e) { fail(e, 'Không làm được.'); return }
    await loadList(); if (c.id === openId) { setOpenId(''); setThread(null) }
  }
  const conceal = (c: Conversation) => c.hidden ? void chatApi.hideConversation(c.id, false).then(() => { toast('Đã hiện lại'); return loadList() }).catch(e => fail(e, 'Không làm được.')) : void away(c, () => chatApi.hideConversation(c.id, true), 'Đã ẩn, có tin mới sẽ hiện lại')
  async function drop(c: Conversation) { if (await confirm(`Xóa cuộc trò chuyện với "${c.name}" ở phía bạn? Tin cũ mất với bạn, người khác vẫn thấy. Không khôi phục được.`, { confirmLabel: 'Xóa', danger: true })) await away(c, () => chatApi.clear(c.id, true), 'Đã xóa ở phía bạn') }
  const rowAct = (run: (c: Conversation) => void) => () => { const c = list?.find(x => x.id === rowMenu?.id); setRowMenu(null); if (c) run(c) }

  const shown = useMemo(() => (list ?? []).filter(c => search.trim() ? vnIncludes(`${c.name} ${c.peer?.name ?? ''}`, search) : filter === 'hidden' ? c.hidden && !!c.last : !c.hidden && (labelOn ? c.label === labelOn : filter === 'unread' ? c.unread > 0 : personal(c) === (filter === 'direct')))
    .sort((a, b) => Number(!!b.top) - Number(!!a.top)), [list, filter, search, labelOn]) // what I keep on top comes first; the rest stays newest first
  const labels = LABELS.filter(l => (list ?? []).some(c => c.label === l.key && !c.hidden)), labelKnown = labels.some(l => l.key === labelOn)
  useEffect(() => { if (labelOn && !labelKnown) setLabelOn('') }, [labelOn, labelKnown])
  const waiting = (list ?? []).filter(c => c.unread > 0), direct = waiting.filter(personal).length
  const counts: Record<Filter, number> = { direct, unread: waiting.length, group: waiting.length - direct, hidden: 0 }, someHidden = (list ?? []).some(c => c.hidden && c.last), rowOf = list?.find(c => c.id === rowMenu?.id)
  useEffect(() => { if (filter === 'hidden' && !someHidden) setFilter('direct') }, [filter, someHidden])
  // Whatever was opened (from a bell, a page, a new group) is in sight in the list; a tab pressed by hand stays.
  const looked = useRef(false)
  useEffect(() => { if (!list || looked.current) return; looked.current = true; if (list.length && !list.some(c => c.kind === 'direct' && !c.hidden)) setFilter('group') }, [list]) // nobody written to yet: start with the groups
  const openKind = open && (personal(open) ? 'direct' : 'group')
  useEffect(() => { if (openKind) setFilter(was => was === 'direct' || was === 'group' ? openKind : was) }, [openId, openKind])
  const grouped = open ? !personal(open) : false
  const messages = thread ? [...(older?.messages.filter(m => m.id < (thread.messages[0]?.id ?? Infinity)) ?? []), ...thread.messages] : null
  const photos: Photo[] = (messages ?? []).flatMap(m => m.files.filter(f => f.kind === 'image' && !f.expired).map(file => ({ file, message: m }))), shot = photos.findIndex(x => x.file.url === photo)
  const more = older ? older.more : !!thread?.has_more
  const closed = open?.kind === 'direct' && open.peer?.working === false
  // A jump (found, pinned): the message comes into sight and stands out for a moment; one not on screen yet is read first.
  const loaded = messages?.length ?? 0, ready = !!thread
  useEffect(() => {
    if (!flash || !ready || !openId) return
    const row = document.getElementById(`chat-m-${flash}`)
    if (!row) { if (fetched.current !== flash) { fetched.current = flash; chatApi.thread(openId, undefined, flash).then(page => setOlder({ messages: page.messages, more: page.has_more })).catch(() => setFlash(0)) } return }
    row.scrollIntoView({ block: 'center' })
    const timer = window.setTimeout(() => setFlash(0), 1800); return () => window.clearTimeout(timer)
  }, [flash, loaded, ready, openId])
  const findOn = finding !== null, findQ = finding?.q.trim() ?? ''
  useEffect(() => { // words typed in the bar: ask once the typing rests, and go to the newest hit
    if (!findOn || !openId) return
    if (findQ.length < 2) { setFinding(f => f && { ...f, hits: [], at: 0, busy: false }); return }
    setFinding(f => f && { ...f, busy: true })
    const timer = window.setTimeout(() => chatApi.find(findQ, openId).then(r => { setFinding(f => f && f.q.trim() === findQ ? { ...f, hits: r.items ?? [], at: 0, busy: false } : f); if (r.items?.[0]) setFlash(r.items[0].id) }).catch(() => setFinding(f => f && { ...f, busy: false })), 250)
    return () => window.clearTimeout(timer)
  }, [findOn, findQ, openId])
  const everywhere = search.trim().length >= 2 ? search.trim() : ''
  useEffect(() => { // the box above the list also looks inside the messages
    if (!everywhere) { setFound([]); return }
    const timer = window.setTimeout(() => chatApi.find(everywhere).then(r => setFound(r.items ?? [])).catch(() => setFound([])), 250)
    return () => window.clearTimeout(timer)
  }, [everywhere])
  const hits = everywhere ? found : []
  // Who is writing: stay at the bottom when already there.
  const writing = open?.typing ?? [], writers = writing.length
  useEffect(() => { const box = log.current; if (writers && box && box.scrollHeight - box.scrollTop - box.clientHeight < 160) end.current?.scrollIntoView({ block: 'end' }) }, [writers])
  // Where each of the others stopped reading; "Đã gửi" while nobody has reached my newest one.
  const readers = new Map<number, Seen[]>(); for (const s of thread?.seen ?? []) readers.set(s.upto, [...(readers.get(s.upto) ?? []), s])
  const newest = messages?.at(-1), unread = !!thread?.seen && !!newest?.mine && !newest.system && !thread.seen.some(s => s.upto >= newest.id) ? newest.id : 0
  const onMenu = menu?.m, answer = (m: ChatMessage) => { setReplyTo(m); input.current?.focus() }
  const icon = (name: Parameters<typeof AppIcon>[0]['name']) => <AppIcon name={name} size={menu?.held ? 21 : 16} />
  const actions: MessageAction[] = !onMenu ? [] : [
    ...!onMenu.recalled && !closed ? [{ label: 'Trả lời', short: 'Trả lời', icon: icon('returned'), run: act(answer) }] : [],
    ...!onMenu.recalled ? [{ label: 'Chuyển tiếp', short: 'Chuyển tiếp', icon: icon('share'), run: act(setForwarding) }] : [],
    ...!onMenu.recalled && onMenu.text ? [{ label: 'Sao chép', short: 'Sao chép', icon: icon('copy'), run: act(copy) }] : [],
    ...!onMenu.recalled && onMenu.files.some(f => f.kind === 'image' && !f.expired) ? [{ label: 'Sao chép ảnh', short: 'Chép ảnh', icon: icon('copy'), run: act(copyPhoto) }] : [],
    ...onMenu.can_recall ? [{ label: 'Thu hồi với mọi người', short: 'Thu hồi', danger: true, icon: <span className="grid -scale-x-100">{icon('returned')}</span>, run: act(recall) }] : [],
    ...!onMenu.recalled && open?.can_pin ? [{ label: onMenu.pinned ? 'Bỏ ghim' : 'Ghim', short: onMenu.pinned ? 'Bỏ ghim' : 'Ghim', icon: icon('pin'), run: act(pin) }] : [],
    ...!onMenu.recalled ? [{ label: onMenu.saved ? 'Bỏ lưu' : 'Lưu tin', short: onMenu.saved ? 'Bỏ lưu' : 'Lưu', icon: icon('bookmark'), run: act(save) }] : [],
    ...!onMenu.recalled && onMenu.text && !onMenu.poll ? [{ label: 'Tạo Task', short: 'Tạo Task', icon: icon('kanban'), run: act(setTasking) }] : [],
    { label: 'Xóa ở phía tôi', short: 'Xóa', danger: true, icon: icon('trash'), run: act(hide) },
  ]

  if (refused) return <section className="tw grid min-h-[320px] place-items-center rounded-card border border-line bg-surface shadow-card"><EmptyState icon="lock" title="Không mở được Tin nhắn" description={refused} /></section>
  return <section className={cx('tw relative flex overflow-hidden bg-surface md:h-[calc(100dvh-128px)] md:min-h-[520px] md:rounded-card md:border md:border-line md:shadow-card', openId ? 'max-md:fixed max-md:inset-x-0 max-md:top-[var(--vvt,0px)] max-md:z-[60] max-md:h-[var(--vvh,100dvh)]' : 'max-md:h-[calc(100dvh-var(--dx-top)-var(--dx-bottom))]')}>
    <aside aria-label="Cuộc trò chuyện" className={cx('flex w-[340px] md:max-lg:w-[280px] shrink-0 flex-col border-r border-line max-md:w-full max-md:border-r-0', open && 'max-md:hidden')}>
      <div className="flex items-center justify-between gap-2 px-4 pt-4 pb-3"><h2 className="text-lg font-semibold text-ink max-md:sr-only">Tin nhắn</h2><span className="flex items-center gap-1 max-md:w-full max-md:justify-between"><button type="button" aria-label="Tin đã lưu" title="Tin đã lưu" className={iconButton} onClick={() => setTool('saved')}><AppIcon name="bookmark" size={18} /></button><Button size="sm" variant="primary" icon="edit" onClick={() => setCreating(true)}>Tin mới</Button></span></div>
      {!refused && <Stories />}
      <div className="px-4"><SearchField aria-label="Tìm cuộc trò chuyện" placeholder="Tìm người, nhóm, tin nhắn" value={search} onChange={e => setSearch(e.target.value)} /></div>
      <div role="group" aria-label="Lọc cuộc trò chuyện" className="flex gap-1.5 px-4 py-3">{FILTERS.filter(([key]) => key !== 'hidden' || someHidden).map(([key, label]) => <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)}
        className={cx('inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full! border px-3 text-[13px] font-medium transition-colors', filter === key ? 'border-primary bg-primary-transparent text-primary' : 'border-line bg-surface text-ink-2 hover:bg-surface-2')}>{label}{counts[key] > 0 && <span className="tabular-nums">{counts[key]}</span>}</button>)}</div>
      {labels.length > 0 && <div role="group" aria-label="Lọc theo nhãn" className="-mt-1 flex gap-1.5 overflow-x-auto px-4 pb-2.5">{labels.map(l => <button key={l.key} type="button" aria-pressed={labelOn === l.key} onClick={() => setLabelOn(labelOn === l.key ? '' : l.key)}
        className={cx('inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-full! border px-2.5 text-xs font-medium transition-colors', labelOn === l.key ? 'bg-surface-2 text-ink' : 'border-line bg-surface text-ink-2 hover:bg-surface-2')} style={labelOn === l.key ? { borderColor: l.tone } : undefined}><span aria-hidden="true" className="size-2 rounded-full" style={{ background: l.tone }} />{l.name}</button>)}</div>}
      <ul data-chat-list="" className="m-0 min-h-0 flex-1 list-none overflow-y-auto p-0 px-2 pb-2">
        {!list ? [0, 1, 2, 3, 4].map(i => <li key={i} className="flex items-center gap-3 px-2 py-2.5"><Skeleton className="size-10 rounded-full" /><span className="grid flex-1 gap-1.5"><Skeleton className="h-3 w-32" /><Skeleton className="h-2.5 w-44" /></span></li>)
          : !shown.length && !hits.length ? <li><EmptyState icon="comment" title={search || filter !== 'direct' ? 'Không có cuộc trò chuyện phù hợp' : 'Chưa có tin nhắn'} /></li>
          : <>{shown.map(c => <li key={c.id} className={cx('flex items-center rounded-lg pr-1 transition-colors', c.id === openId ? 'bg-primary-transparent' : 'hover:bg-surface-2')}><button type="button" aria-current={c.id === openId} onClick={() => pick(c.id)} className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-lg! border-0 bg-transparent py-2.5 pr-1 pl-2 text-left focus-visible:shadow-ring focus-visible:outline-none">
            <span className="relative flex shrink-0"><Face c={c} />{c.peer?.online && <OnlineDot />}</span>
            <span className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)] gap-0.5">
              <span className="flex items-baseline justify-between gap-2"><span className="flex min-w-0 items-center gap-1"><b className={cx('truncate text-sm text-ink', c.unread ? 'font-semibold' : 'font-medium')}>{c.name}</b><AwayTag p={c.peer} />{c.top && <span title="Đã ghim lên đầu" aria-label="Đã ghim lên đầu" className="flex shrink-0 text-ink-3"><AppIcon name="pin" size={12} /></span>}</span>{c.last && <time className={cx('shrink-0 text-[11.5px] tabular-nums', c.unread ? 'font-medium text-primary' : 'text-ink-3')}>{short(c.last.at)}</time>}</span>
              <span className="flex items-center justify-between gap-2">{c.typing?.length ? <span className="truncate text-[13px] font-medium text-primary">{c.kind === 'direct' ? 'Đang gõ…' : `${c.typing.map(p => p.name.split(' ').at(-1)).join(', ')} đang gõ…`}</span> : <span className={cx('truncate text-[13px]', c.unread ? 'font-medium text-ink' : 'text-ink-3')}>{c.last ? `${c.last.mine ? 'Bạn: ' : c.kind !== 'direct' ? `${c.last.sender}: ` : ''}${c.last.text}` : ' '}</span>}
                <LabelTag label={c.label} />{c.mentioned && <span title="Có người nhắc đến bạn" aria-label="Có người nhắc đến bạn" className="grid size-5 shrink-0 place-items-center rounded-full bg-danger text-[11px] font-bold text-white">@</span>}{c.unread > 0 ? <span aria-label={`${c.unread} tin chưa đọc`} className={cx('grid h-5 min-w-5 shrink-0 place-items-center rounded-full px-1.5 text-[11px] font-semibold text-white tabular-nums', c.muted ? 'bg-ink-3' : 'bg-primary')}>{c.unread > 99 ? '99+' : c.unread}</span> : c.muted ? <span className="shrink-0 text-[11px] text-ink-3">Đã tắt báo</span> : null}</span>
            </span>
          </button><button type="button" aria-label={`Tùy chọn với ${c.name}`} title="Tùy chọn" aria-haspopup="menu" aria-expanded={rowMenu?.id === c.id} className="grid size-9 shrink-0 cursor-pointer place-items-center rounded-full! border-0 bg-transparent text-ink-3 transition-colors hover:bg-line hover:text-ink focus-visible:shadow-ring focus-visible:outline-none" onClick={e => setRowMenu(rowMenu?.id === c.id ? null : { id: c.id, anchor: e.currentTarget })}><AppIcon name="more" size={18} /></button></li>)}
            {hits.length > 0 && <li className="px-2 pt-3 pb-1 text-xs font-semibold text-ink-3">Tin nhắn</li>}
            {hits.map(f => { const c = list?.find(x => x.id === f.conversation)
              return c && <li key={`f${f.id}`}><button type="button" aria-label={`Tới tin của ${f.name} trong ${c.name}`} onClick={() => { pick(c.id); setFlash(f.id) }} className="flex w-full cursor-pointer items-center gap-3 rounded-lg! border-0 bg-transparent px-2 py-2 text-left transition-colors hover:bg-surface-2 focus-visible:shadow-ring focus-visible:outline-none">
                <Face c={c} size={36} /><span className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)] gap-0.5"><span className="flex items-baseline justify-between gap-2"><b className="truncate text-sm font-medium text-ink">{c.name}</b><time className="shrink-0 text-[11.5px] text-ink-3 tabular-nums">{short(f.at)}</time></span>
                  <span className="truncate text-[13px] text-ink-3">{f.name}: <Marked text={f.text} find={everywhere} /></span></span></button></li> })}</>}
      </ul>
    </aside>

    {!open ? <div className="grid flex-1 place-items-center max-md:hidden"><EmptyState icon="comment" title="Chọn một cuộc trò chuyện" /></div>
      : <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center gap-3 border-b border-line px-4 py-2.5 max-md:px-2 max-md:pt-[max(10px,env(safe-area-inset-top))]">
          <button type="button" aria-label="Quay lại" className={cx(iconButton, 'md:hidden')} onClick={() => { if (window.history.state?.chat) window.history.back(); else setOpenId('') }}><AppIcon name="chevronLeft" size={18} /></button>
          {/* Like Messenger: the face and the name on top open the person's page, or the group's settings. */}
          <button type="button" aria-label={open.peer ? `Ảnh đại diện của ${open.peer.name}` : 'Ảnh nhóm'} title={open.peer ? 'Xem trang cá nhân' : 'Cài đặt nhóm'} className="relative block shrink-0 cursor-pointer rounded-full! border-0 bg-transparent p-0 focus-visible:shadow-ring focus-visible:outline-none after:absolute after:-inset-1" onClick={onTop}><Face c={open} size={36} />{open.peer?.online && <OnlineDot />}</button>
          <span className="grid min-w-0 flex-1"><button type="button" title={open.peer ? 'Xem trang cá nhân' : 'Cài đặt nhóm'} className="min-w-0 cursor-pointer truncate rounded-sm! border-0 bg-transparent p-0 text-left hover:underline focus-visible:shadow-ring focus-visible:outline-none" onClick={onTop}><b className="text-[15px] font-semibold text-ink">{open.name}</b></button><small className="truncate text-xs text-ink-3">{[open.kind === 'cloud' ? 'Chỉ mình bạn thấy' : grouped ? `${open.members_count} thành viên${open.online ? ` · ${open.online} đang hoạt động` : ''}` : [open.peer?.title, awayText(open.peer), activeText(open.peer)].filter(Boolean).join(' · '), vanishText(open.vanish)].filter(Boolean).join(' · ')}</small></span>
          <button type="button" aria-label="Tìm trong cuộc trò chuyện" aria-pressed={findOn} title="Tìm trong cuộc trò chuyện" className={cx(iconButton, findOn && 'bg-surface-2 text-ink')} onClick={() => setFinding(f => f ? null : { q: '', hits: [], at: 0, busy: false })}><AppIcon name="search" size={18} /></button>
          <button type="button" aria-label={open.muted ? 'Bật thông báo' : 'Tắt thông báo'} aria-pressed={open.muted} title={open.muted ? 'Bật thông báo' : 'Tắt thông báo'} className={cx(iconButton, 'max-md:hidden', open.muted && 'text-warning')} onClick={() => mute(open)}><AppIcon name="bell" size={18} /></button>
          <button type="button" aria-label="Ảnh, tệp và link" title="Ảnh, tệp và link đã gửi" className={iconButton} onClick={() => setSharedOpen(true)}><AppIcon name="image" size={18} /></button>
          <button type="button" aria-label="Cài đặt cuộc trò chuyện" title="Cài đặt" className={iconButton} onClick={() => setConfiguring(true)}><AppIcon name="settings" size={18} /></button>
        </header>
        {finding && <FindBar value={finding.q} onChange={q => setFinding({ ...finding, q })} at={finding.at} total={finding.hits.length} busy={finding.busy} onStep={step} onClose={() => { setFinding(null); input.current?.focus() }} />}
        {!!open.pins?.length && <PinBar key={open.id} pins={open.pins} onJump={setFlash} onUnpin={open.can_pin ? id => void unpin(id) : undefined} />}

        <div ref={log} role="log" aria-label="Tin nhắn" style={lookStyle(open)} className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto bg-surface-2/50 px-4 py-3 max-md:px-3">
          {!messages ? <div className="grid gap-3">{[0, 1, 2].map(i => <Skeleton key={i} className={cx('h-10 w-56 rounded-2xl', i === 1 && 'ml-auto')} />)}</div>
            : <>{more && <p className="mb-2 text-center"><Button size="sm" variant="ghost" onClick={loadOlder}>Xem tin cũ hơn</Button></p>}{messages.map((m, i) => { const prev = messages[i - 1], next = messages[i + 1], lastOfRun = !next || next.system || next.sender.code !== m.sender.code || day(next.at) !== day(m.at), newDay = !prev || day(prev.at) !== day(m.at), first = newDay || prev.sender.code !== m.sender.code || prev.system
              return <div key={m.id} id={`chat-m-${m.id}`} className={cx('-mx-2 rounded-xl px-2 transition-colors duration-500', flash === m.id && 'bg-[#FEC84B]/40')}>
                {newDay && <p className="my-3 text-center text-[11.5px] font-medium text-ink-3">{dayLabel(m.at)}</p>}
                {m.system ? <p className="mx-auto my-2 w-fit max-w-[90%] rounded-full bg-surface/85 px-3 py-1 text-center text-xs text-ink-2 [overflow-wrap:anywhere]"><b className="font-medium">{m.mine ? 'Bạn' : m.sender.nick || m.sender.name}</b> {m.text}</p> : <TouchRow mine={m.mine} className={cx('group flex items-end gap-2', m.mine ? 'flex-row-reverse' : '', first ? 'mt-3' : 'mt-0.5')}
                  onHold={row => { input.current?.blur(); setMenu({ m, anchor: row, held: row.getBoundingClientRect() }) }} onReply={m.recalled || closed ? undefined : () => answer(m)} onLike={m.recalled ? undefined : () => void react(m, '❤️')}>
                  {/* Like Messenger: the face stands beside the last bubble of a run, level with the bubble (the time is below it). */}
                  {!m.mine && <span data-chat-face={lastOfRun || undefined} className="mb-[18px] flex w-7 shrink-0">{lastOfRun && (toWall ? <button type="button" tabIndex={-1} aria-label={`Trang cá nhân của ${m.sender.name}`} className="relative block size-7 cursor-pointer rounded-full! border-0 bg-transparent p-0 after:absolute after:-inset-2" onClick={e => onFace(m.sender, e.currentTarget)}><Avatar name={initials(m.sender.name)} seed={m.sender.code} size={28} /></button> : <Avatar name={initials(m.sender.name)} seed={m.sender.code} size={28} />)}</span>}
                  <div className={cx('grid max-w-[76%] min-w-0 shrink grid-cols-[minmax(0,1fr)] gap-0.5 lg:max-w-[560px]', m.mine ? 'justify-items-end' : 'justify-items-start')}>
                    {first && !m.mine && grouped && (toWall ? <button type="button" title="Xem trang cá nhân" className="ml-3 max-w-full cursor-pointer truncate rounded-sm! border-0 bg-transparent p-0 text-[11.5px] font-medium text-ink-3 hover:text-ink hover:underline focus-visible:shadow-ring focus-visible:outline-none" onClick={() => toWall(m.sender.code)}>{m.sender.nick || m.sender.name}</button> : <span className="max-w-full truncate pl-3 text-[11.5px] font-medium text-ink-3">{m.sender.nick || m.sender.name}</span>)}
                    {m.forwarded && <span className="flex items-center gap-1 px-1 text-[11.5px] text-ink-3"><AppIcon name="share" size={11} />Đã chuyển tiếp</span>}
                    {m.recalled ? <p className="rounded-2xl border border-dashed border-line-2 px-3 py-1.5 text-[13px] text-ink-3 italic">Tin nhắn đã thu hồi</p>
                      : m.sticker ? <Sticker id={m.sticker} />
                      : m.poll ? <PollCard poll={m.poll} onVote={options => void vote(m, options)} onClose={() => void closePoll(m)} />
                      : m.text && !m.reply_to && !m.files.length && onlyFaces(m.text) ? <p className="m-0 px-1 text-[44px] leading-tight">{m.text}</p>
                      : <>
                        {/* Like Messenger: photos stand on their own, at their own shape; words and files go in the bubble under them. */}
                        <Photos files={m.files} onOpen={setPhoto} />
                        <Media files={m.files} mine={m.mine} />
                        {(m.text || m.reply_to || m.files.some(f => f.kind === 'file' || f.expired)) && <div className={cx('max-w-full min-w-0 overflow-hidden rounded-2xl text-sm leading-relaxed [overflow-wrap:anywhere]', m.mine ? 'bg-[var(--chat-tone)] text-white' : 'border border-line bg-surface text-ink')}>
                        {m.reply_to && <p className={cx('mx-1.5 my-1.5 truncate rounded-xl px-2.5 py-1 text-[12.5px]', m.mine ? 'bg-white/15' : 'bg-surface-2 text-ink-2')}><b className="font-semibold">{m.reply_to.name}</b> {m.reply_to.text}</p>}
                        {m.files.filter(f => f.expired).map(f => <p key={f.name} className={cx('mx-1.5 mt-1.5 flex items-center gap-2 rounded-xl px-2.5 py-2 text-[13px] opacity-70', m.mine ? 'bg-white/15' : 'bg-surface-2')}><AppIcon name="paperclip" size={15} /><span className="min-w-0 flex-1 truncate">{f.name}</span><span className="shrink-0">Hết hạn lưu</span></p>)}
                        {m.files.filter(f => f.kind === 'file' && !f.expired).map(f => <a key={f.url} href={f.url} download={f.name} className={cx('mx-1.5 mt-1.5 flex items-center gap-2 rounded-xl px-2.5 py-2 text-[13px] no-underline', m.mine ? 'bg-white/15 text-white' : 'bg-surface-2 text-ink')}><AppIcon name="paperclip" size={15} /><span className="min-w-0 flex-1 truncate font-medium">{f.name}</span><span className="shrink-0 opacity-70">{sizeText(f.size)}</span></a>)}
                        {m.text && <p className="px-3 py-1.5 whitespace-pre-wrap"><Named m={m} onWall={toWall} find={findQ} /></p>}
                      </div>}</>}
                    {m.link && !m.recalled && <LinkCard link={m.link} />}
                    {m.reactions.length > 0 && <span role="group" aria-label="Cảm xúc" className="-mt-1.5 flex flex-wrap gap-1 px-1.5">{m.reactions.map(x => <button key={x.emoji} type="button" aria-pressed={x.mine} title={x.names.join(', ')} aria-label={`${x.emoji} ${x.count} người: ${x.names.join(', ')}`} onClick={() => react(m, x.emoji)}
                      className={cx('inline-flex h-6 cursor-pointer items-center gap-1 rounded-full! border px-1.5 text-[12px] leading-none tabular-nums shadow-xs transition-colors', x.mine ? 'border-primary bg-primary-transparent font-semibold text-primary' : 'border-line bg-surface text-ink-2 hover:bg-surface-2')}><span aria-hidden="true">{x.emoji}</span>{x.count}</button>)}</span>}
                    <span className="px-1 text-[11px] text-ink-3 tabular-nums">{m.pinned && <span title="Đã ghim" className="mr-1 inline-block align-[-2px] text-primary"><AppIcon name="pin" size={11} /></span>}{m.expires_at && <span title={`Tự hủy lúc ${new Date(m.expires_at).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' })}`} className="mr-1 inline-block align-[-2px] text-ink-3"><AppIcon name="clock" size={11} /></span>}{m.saved && <span title="Đã lưu" className="mr-1 inline-block align-[-2px] text-ink-3"><AppIcon name="bookmark" size={11} /></span>}{clock(m.at)}{m.edited && ' · đã sửa'}{unread === m.id && ' · Đã gửi'}</span>
                  </div>
                  <span className="mb-5 flex shrink-0 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 has-[[aria-expanded=true]]:opacity-100 max-md:opacity-100">
                    {!m.recalled && !closed && <button type="button" aria-label="Trả lời" title="Trả lời" className={cx(iconButton, 'size-7 max-md:hidden')} onClick={() => { setReplyTo(m); input.current?.focus() }}><AppIcon name="returned" size={15} /></button>}
                    <button type="button" aria-label="Tùy chọn tin nhắn" title="Cảm xúc và tùy chọn" aria-haspopup="menu" aria-expanded={menu?.m.id === m.id} className={cx(iconButton, 'size-7 pointer-coarse:hidden')} onClick={e => { const anchor = e.currentTarget; setMenu(was => was?.m.id === m.id ? null : { m, anchor }) }}><AppIcon name="smile" size={16} /></button>
                  </span>
                </TouchRow>}
                {readers.has(m.id) && <SeenFaces people={readers.get(m.id)!} onOpen={grouped ? anchor => setSeenOf(was => was?.anchor === anchor ? null : { people: readers.get(m.id)!, anchor }) : undefined} />}
              </div> })}</>}
          {writers > 0 && messages && <TypingRow people={writing} />}
          <div ref={end} />
        </div>

        {closed ? <p className="border-t border-line px-4 py-3 text-center text-[13px] text-ink-3">Người này không còn làm việc.</p> : <footer className="relative border-t border-line px-3 py-2.5 max-md:pb-[max(10px,env(safe-area-inset-bottom))]">
          {hints.length > 0 && <StickerHints ids={hints} onPick={id => void sendHint(id)} onClose={() => { setHushed(hint.ids.join()); input.current?.focus() }} />}
          {replyTo && <p className="mb-2 flex items-center gap-2 rounded-lg bg-surface-2 py-1.5 pr-1 pl-3 text-[13px] text-ink-2"><span className="min-w-0 flex-1 truncate"><b className="font-semibold text-ink">{replyTo.mine ? 'Bạn' : replyTo.sender.name}</b> {gist(replyTo)}</span><button type="button" aria-label="Bỏ trả lời" className={cx(iconButton, 'size-7')} onClick={() => setReplyTo(null)}><AppIcon name="close" size={14} /></button></p>}
          {files.length > 0 && <ul className="m-0 mb-2 flex list-none flex-wrap gap-2 p-0">{files.map(f => <li key={f.url} className="flex items-center gap-2 rounded-lg border border-line bg-surface py-1 pr-1 pl-1.5 text-[13px] text-ink">
            {f.kind === 'image' ? <img src={f.url} alt="" className="size-8 rounded object-cover" /> : <AppIcon name="paperclip" size={15} />}<span className="max-w-40 truncate">{f.name}</span>
            <button type="button" aria-label={`Bỏ ${f.name}`} className={cx(iconButton, 'size-6')} onClick={() => dropFiles([f])}><AppIcon name="close" size={13} /></button></li>)}</ul>}
          {tag && choices.length > 0 && <ul id="chat-tag" role="listbox" aria-label="Nhắc tên" className="m-0 mb-2 max-h-64 list-none overflow-y-auto rounded-xl border border-line bg-surface p-1 shadow-pop">{choices.map((p, i) => <li key={p.code} id={`chat-tag-${i}`} role="option" aria-selected={i === tag.index} onPointerDown={e => { e.preventDefault(); name(p) }} onPointerMove={() => { if (tag.index !== i) setTag({ ...tag, index: i }) }}
            className={cx('flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5', i === tag.index && 'bg-surface-2')}>{p.code === TAG_ALL.code ? <span className="grid size-7 shrink-0 place-items-center rounded-full bg-primary-transparent text-primary"><AppIcon name="people" size={16} /></span> : <Avatar name={initials(p.name)} seed={p.code} size={28} />}<b className="truncate text-sm font-medium text-ink">{p.name}</b><small className="truncate text-xs text-ink-3">{p.title}</small></li>)}</ul>}
          {offers.length > 0 && <ul id="chat-quick" role="listbox" aria-label="Tin nhắn nhanh" className="m-0 mb-2 max-h-64 list-none overflow-y-auto rounded-xl border border-line bg-surface p-1 shadow-pop">{offers.map((q, i) => <li key={q.id} role="option" aria-selected={i === Math.min(quickAt, offers.length - 1)} onPointerDown={e => { e.preventDefault(); takeQuick(q) }} onPointerMove={() => { if (quickAt !== i) setQuickAt(i) }}
            className={cx('flex cursor-pointer items-baseline gap-2.5 rounded-lg px-2.5 py-1.5', i === Math.min(quickAt, offers.length - 1) && 'bg-surface-2')}><b className="shrink-0 text-sm font-semibold text-primary">/{q.shortcut}</b><span className="truncate text-[13px] text-ink-2">{q.text}</span></li>)}</ul>}
          {voice ? <VoiceBar onSend={sendVoice} onClose={() => setVoice(false)} /> : <div className="flex items-end gap-1.5">
            <input ref={picker} type="file" multiple className="visually-hidden" onChange={e => attach(e.target.files)} />
            <button type="button" aria-label="Đính kèm ảnh hoặc tệp" title="Đính kèm" className={iconButton} onClick={e => { if (isTouch() && 'read' in (navigator.clipboard ?? {})) setAttaching(attaching ? null : e.currentTarget); else picker.current?.click() }}><AppIcon name="paperclip" size={18} /></button>
            <button type="button" aria-label="Nhãn dán" title="Nhãn dán" aria-haspopup="menu" aria-expanded={!!stickers} className={iconButton} onClick={e => { const anchor = e.currentTarget; setStickers(was => was ? null : anchor) }}><AppIcon name="sticker" size={18} /></button>
            <button type="button" aria-label="Thêm: bình chọn, nhắc hẹn, tin nhắn nhanh" title="Bình chọn, nhắc hẹn, tin nhắn nhanh" aria-haspopup="menu" aria-expanded={!!adding} className={iconButton} onClick={e => { const anchor = e.currentTarget; setAdding(was => was ? null : anchor) }}><AppIcon name="plus" size={18} /></button>
            <span className="relative flex min-w-0 flex-1"><textarea ref={input} rows={1} aria-label="Soạn tin nhắn" placeholder={window.matchMedia('(max-width: 767.98px)').matches ? 'Nhập tin nhắn' : 'Nhập tin nhắn, gõ @ để nhắc tên'} aria-controls={choices.length ? 'chat-tag' : undefined} aria-activedescendant={tag && choices.length ? `chat-tag-${tag.index}` : undefined} value={text} onChange={e => write(e.target.value, e.target.selectionStart)} className={cx(INP, 'max-h-32 min-h-9 flex-1 resize-none rounded-2xl! pr-10! [field-sizing:content]')}
              onPaste={e => { const got = [...e.clipboardData.files]; if (got.length && !e.clipboardData.getData('text/plain')) { e.preventDefault(); void attach(got) } }}
              onKeyDown={e => {
                if (e.key === 'Escape' && hints.length) { e.stopPropagation(); setHushed(hint.ids.join()); return }
                if (offers.length && !e.nativeEvent.isComposing) {
                  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setQuickAt((Math.min(quickAt, offers.length - 1) + (e.key === 'ArrowDown' ? 1 : offers.length - 1)) % offers.length); return }
                  if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); takeQuick(offers[Math.min(quickAt, offers.length - 1)]); return }
                }
                if (tag && choices.length && !e.nativeEvent.isComposing) {
                  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setTag({ ...tag, index: (tag.index + (e.key === 'ArrowDown' ? 1 : choices.length - 1)) % choices.length }); return }
                  if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); name(choices[Math.min(tag.index, choices.length - 1)]); return }
                  if (e.key === 'Escape') { e.stopPropagation(); setTag(null); return }
                }
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !isTouch()) { // a phone's Enter starts a new line, like Messenger
                  e.preventDefault(); void send() } }} />
              <button type="button" aria-label="Biểu tượng cảm xúc" title="Biểu tượng cảm xúc" aria-haspopup="menu" aria-expanded={!!emoji} className={cx(iconButton, 'absolute right-0.5 bottom-0 rounded-full!')} onClick={e => { const anchor = e.currentTarget; setEmoji(was => was ? null : anchor) }}><AppIcon name="smile" size={19} /></button></span>
            {!text.trim() && !files.length && canRecord() ? <Button variant="primary" icon="mic" square aria-label="Ghi tin thoại" title="Ghi tin thoại" onClick={() => setVoice(true)} />
              : <Button variant="primary" icon="send" square aria-label="Gửi" busy={sending} disabled={!text.trim() && !files.length} onClick={send} />}
          </div>}
        </footer>}
      </div>}

    {configuring && open && <ConversationSettings key={open.id} c={open} me={session.employee_code ?? ''} onOpenWall={toWall} onClose={() => setConfiguring(false)} onChanged={() => { setRoster(null); void loadThread(open.id); void loadList() }}
      onCleared={() => { setConfiguring(false); setOlder(null); setReplyTo(null); void loadThread(open.id); void loadList() }} onGone={() => { setConfiguring(false); setOpenId(''); setThread(null); void loadList() }} />}
    {photo && shot >= 0 && <PhotoViewer photos={photos} at={shot} when={iso => `${clock(iso)} ${dayLabel(iso)}`} onStep={i => setPhoto(photos[i].file.url)} onClose={() => setPhoto('')} onReact={react} onForward={setForwarding}
      onReply={closed ? undefined : m => { setPhoto(''); setReplyTo(m); input.current?.focus() }} />}
    {sharedOpen && open && <SharedItems key={open.id} c={open} onClose={() => setSharedOpen(false)} />}
    {emoji && <Floating anchor={emoji} onClose={closeEmoji} label="Biểu tượng cảm xúc" className="w-[min(348px,calc(100vw-16px))]"><EmojiPicker onPick={addFace} /></Floating>}
    {seenOf && <Floating anchor={seenOf.anchor} onClose={closeSeen} label="Đã xem" className="w-60">
      <p className="m-0 px-2.5 pt-1.5 pb-1 text-xs font-medium text-ink-3 tabular-nums">Đã xem · {seenOf.people.length}</p>
      {seenOf.people.map(p => <p key={p.code} className="m-0 flex items-center gap-2.5 px-2.5 py-1.5 text-sm text-ink"><Avatar name={initials(p.name)} seed={p.code} size={24} /><span className="min-w-0 truncate">{p.name}</span></p>)}
    </Floating>}
    {faceMenu && <Floating anchor={faceMenu.anchor} onClose={closeFaceMenu} label={faceMenu.p.name} className="w-60">
      <p className="m-0 flex items-center gap-2.5 px-2.5 pt-1.5 pb-2"><Avatar name={initials(faceMenu.p.name)} seed={faceMenu.p.code} size={36} /><b className="min-w-0 truncate text-sm font-semibold text-ink">{faceMenu.p.name}</b></p>
      <button type="button" role="menuitem" className={menuItem} onClick={() => toWall?.(faceMenu.p.code)}><AppIcon name="profile" size={16} />Xem trang cá nhân</button>
      <button type="button" role="menuitem" className={menuItem} onClick={() => writeTo(faceMenu.p)}><AppIcon name="send" size={16} />Nhắn tin</button>
    </Floating>}
    {rowMenu && rowOf && <Floating anchor={rowMenu.anchor} onClose={closeRowMenu} label={`Tùy chọn với ${rowOf.name}`} className="w-56">
      <button type="button" role="menuitem" className={menuItem} onClick={rowAct(onTopRow)}><AppIcon name="pin" size={16} />{rowOf.top ? 'Bỏ ghim' : 'Ghim lên đầu'}</button>
      <div role="group" aria-label="Nhãn" className="flex items-center gap-1 px-2.5 py-1">{LABELS.map(l => <button key={l.key} type="button" role="menuitemradio" aria-checked={rowOf.label === l.key} aria-label={`Nhãn ${l.name}`} title={l.name} onClick={rowAct(c => onLabel(c, l.key))}
        className="grid size-8 cursor-pointer place-items-center rounded-full! border-2 bg-transparent transition-colors hover:bg-surface-2 focus-visible:shadow-ring focus-visible:outline-none" style={{ borderColor: rowOf.label === l.key ? l.tone : 'transparent' }}><span aria-hidden="true" className="size-3.5 rounded-full" style={{ background: l.tone }} /></button>)}</div>
      <button type="button" role="menuitem" className={menuItem} onClick={rowAct(mute)}><AppIcon name="bell" size={16} />{rowOf.muted ? 'Bật thông báo' : 'Tắt thông báo'}</button>
      <button type="button" role="menuitem" className={menuItem} onClick={rowAct(conceal)}><AppIcon name="archive" size={16} />{rowOf.hidden ? 'Bỏ ẩn' : 'Ẩn cuộc trò chuyện'}</button>
      <button type="button" role="menuitem" className={cx(menuItem, 'text-danger!')} onClick={rowAct(drop)}><AppIcon name="trash" size={16} />Xóa cuộc trò chuyện</button>
    </Floating>}
    {menu?.held && <HoldMenu row={menu.held} mine={menu.m.mine} felt={menu.m.recalled ? null : menu.m.reactions.filter(x => x.mine).map(x => x.emoji)} actions={actions} onFeel={emoji => act(m => react(m, emoji))()} onClose={closeMenu} />}
    {menu && !menu.held && <Floating anchor={menu.anchor} onClose={closeMenu} label="Tùy chọn tin nhắn" className="w-56 p-1.5">
      {!menu.m.recalled && <div role="group" aria-label="Thả cảm xúc" className="mb-1 flex justify-between border-b border-line pb-1.5">{REACTIONS.map(emoji => { const mine = menu.m.reactions.some(x => x.emoji === emoji && x.mine)
        return <button key={emoji} type="button" role="menuitemcheckbox" aria-checked={mine} aria-label={`Thả ${emoji}`} onClick={act(m => react(m, emoji))} className={cx('grid size-8 cursor-pointer place-items-center rounded-full! border-0 text-[19px] leading-none transition-transform hover:scale-125 focus-visible:shadow-ring focus-visible:outline-none', mine ? 'bg-primary-transparent' : 'bg-transparent')}>{emoji}</button> })}</div>}
      {actions.map(x => <button key={x.label} type="button" role="menuitem" className={cx(menuItem, x.danger && 'text-danger!')} onClick={x.run}>{x.icon}{x.label}</button>)}
    </Floating>}
    {attaching && <Floating anchor={attaching} onClose={closeAttach} label="Đính kèm" className="w-56">
      <button type="button" role="menuitem" className={menuItem} onClick={() => { setAttaching(null); picker.current?.click() }}><AppIcon name="image" size={16} />Chọn ảnh, tệp</button>
      <button type="button" role="menuitem" className={menuItem} onClick={() => void pastePhoto()}><AppIcon name="copy" size={16} />Dán ảnh đã chép</button>
    </Floating>}
    {stickers && <Floating anchor={stickers} onClose={closeStickers} label="Nhãn dán" className="w-[min(352px,calc(100vw-16px))] p-2">
      <StickerPicker onPick={sendSticker} className="max-h-[min(312px,50dvh)]" />
    </Floating>}
    {adding && <Floating anchor={adding} onClose={closeAdding} label="Thêm" className="w-56">
      <button type="button" role="menuitem" className={menuItem} onClick={() => { setAdding(null); setTool('poll') }}><AppIcon name="chart" size={16} />Bình chọn</button>
      <button type="button" role="menuitem" className={menuItem} onClick={() => { setAdding(null); setTool('remind') }}><AppIcon name="clock" size={16} />Nhắc hẹn</button>
      <button type="button" role="menuitem" className={menuItem} onClick={() => { setAdding(null); setTool('quick') }}><AppIcon name="bolt" size={16} />Tin nhắn nhanh</button>
      {open?.can_vanish && <button type="button" role="menuitem" className={menuItem} onClick={() => { setAdding(null); setTool('vanish') }}><AppIcon name="clock" size={16} />Tin tự hủy</button>}
    </Floating>}
    {tool === 'poll' && open && <PollMaker c={open} onClose={() => setTool(null)} onMade={() => { setTool(null); void loadThread(open.id); void loadList() }} />}
    {tool === 'remind' && open && <Reminders c={open} onClose={() => setTool(null)} />}
    {tool === 'vanish' && open && <VanishPicker c={open} onClose={() => setTool(null)} onDone={() => { setTool(null); void loadThread(open.id); void loadList() }} />}
    {tool === 'quick' && <QuickManager items={quick ?? []} onChange={setQuick} onClose={() => setTool(null)} />}
    {tool === 'saved' && <SavedList list={list ?? []} onJump={f => { pick(f.conversation); setFlash(f.id); setTool(null) }} onClose={() => setTool(null)} />}
    {tasking && open && <TaskFromMessage c={open} m={tasking} onClose={() => setTasking(null)} onMade={title => {
      const from = tasking; setTasking(null); toast('Đã tạo Task trong Quản lý Task')
      if (!closed) void chatApi.send(open.id, { text: `📋 Đã tạo Task: ${title}`, reply_to: from.id, files: [], mentions: [] }).then(() => { void loadThread(open.id); void loadList() }).catch(() => undefined) }} />}
    {forwarding && open && <Forward message={forwarding} from={open.id} places={list ?? []} onClose={() => setForwarding(null)} onSent={() => { setForwarding(null); void loadThread(open.id); void loadList() }} />}
    {confirmDialog}
    {creating && <NewConversation onClose={() => setCreating(false)} onOpened={async c => { setCreating(false); await loadList(); pick(c.id) }} />}
  </section>
}

function NewConversation({ onClose, onOpened }: { onClose: () => void; onOpened: (c: Conversation) => void }) {
  const [picked, setPicked] = useState<string[]>([])
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const group = picked.length > 1
  async function start() {
    setBusy(true)
    try { onOpened(await chatApi.open(picked, group ? name.trim() : '')) } catch (e) { toast(e instanceof Error ? e.message : 'Không mở được cuộc trò chuyện.', 'danger'); setBusy(false) }
  }
  return <Modal onClose={onClose} className="max-w-md">
    <ModalHeader title="Tin nhắn mới" onClose={onClose} />
    <PeoplePicker picked={picked} onChange={setPicked}>{group && <input aria-label="Tên nhóm" placeholder="Tên nhóm" maxLength={60} className={INP} value={name} onChange={e => setName(e.target.value)} />}</PeoplePicker>
    <div className="flex items-center justify-between gap-3 border-t border-line px-5 py-3"><span className="text-[13px] text-ink-3 tabular-nums">{picked.length > 0 && `Đã chọn ${picked.length}`}</span>
      <Button variant="primary" busy={busy} disabled={!picked.length || (group && !name.trim())} onClick={start}>{group ? 'Tạo nhóm' : 'Nhắn tin'}</Button></div>
  </Modal>
}

function Forward({ message, from, places, onClose, onSent }: { message: ChatMessage; from: string; places: Conversation[]; onClose: () => void; onSent: () => void }) {
  const [picked, setPicked] = useState<string[]>([])
  const [search, setSearch] = useState('')
  const [busy, setBusy] = useState(false)
  // A private chat with someone who left takes nothing more.
  const shown = places.filter(c => !(c.kind === 'direct' && c.peer?.working === false) && (!search.trim() || vnIncludes(c.name, search)))
  async function go() {
    setBusy(true)
    try { const done = await chatApi.forward(from, message.id, picked); toast(`Đã chuyển tiếp tới ${done.sent} cuộc trò chuyện`); onSent() } catch (e) { toast(e instanceof Error ? e.message : 'Không chuyển tiếp được.', 'danger'); setBusy(false) }
  }
  return <Modal onClose={onClose} className="max-w-md" z="z-[90]">
    <ModalHeader title="Chuyển tiếp" onClose={onClose} />
    <div className="grid gap-3 px-5 pt-4">
      <p className="flex items-center gap-2 rounded-lg bg-surface-2 px-3 py-2 text-[13px] text-ink-2"><AppIcon name="share" size={14} /><span className="min-w-0 flex-1 truncate">{gist(message)}{message.files.length > 0 && (message.text ? ` · ${message.files.length} tệp` : '')}</span></p>
      <SearchField autoFocus aria-label="Tìm nơi nhận" placeholder="Tìm người hoặc nhóm" value={search} onChange={e => setSearch(e.target.value)} />
    </div>
    <ul className="m-0 min-h-48 list-none overflow-y-auto p-2 px-3">{!shown.length ? <li><EmptyState icon="search" title="Không có cuộc trò chuyện phù hợp" /></li> : shown.map(c => { const on = picked.includes(c.id), full = !on && picked.length >= MAX_FORWARD
      return <li key={c.id}><label className={cx('flex items-center gap-3 rounded-lg px-2 py-2 transition-colors', full ? 'opacity-50' : 'cursor-pointer', on ? 'bg-primary-transparent' : !full && 'hover:bg-surface-2')}>
        <input type="checkbox" className="size-4 accent-[var(--color-primary)]" checked={on} disabled={full} onChange={() => setPicked(all => on ? all.filter(x => x !== c.id) : [...all, c.id])} />
        <Face c={c} size={32} /><span className="grid min-w-0 flex-1"><b className="truncate text-sm font-medium text-ink">{c.name}</b><small className="truncate text-xs text-ink-3">{c.kind === 'direct' ? c.peer?.title ?? '' : `${c.members_count} thành viên`}</small></span></label></li> })}</ul>
    <div className="flex items-center justify-between gap-3 border-t border-line px-5 py-3"><span className="text-[13px] text-ink-3 tabular-nums">{picked.length > 0 && `Đã chọn ${picked.length}/${MAX_FORWARD}`}</span>
      <Button variant="primary" icon="send" busy={busy} disabled={!picked.length} onClick={go}>Chuyển tiếp</Button></div>
  </Modal>
}
