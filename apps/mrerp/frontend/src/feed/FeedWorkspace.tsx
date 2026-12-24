import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../api'
import { AppIcon } from '../components/AppIcon'
import { ConfirmDialog } from '../components/ConfirmDialog'
import type { FeedAudienceOptions, FeedComment, FeedHighlights, FeedPost, LeaderboardRow, ReactionKind, Session } from '../types'
import { ChristmasFrame } from '../components/WinterEffect'
import { loadTopSales, type TopSeller } from './topSales'
import { tierLabel } from '../rewards/ranking-utils'
import { LocalThumb, PostImages, Viewer, isPhoto } from './PostImages'
import { ReactionPeople } from './ReactionPeople'
import { reactionOf, reactions } from './reactions'
import { CommentBox, type CommentDraft, FoldText, MentionField, type Person, PhotoWithThread, type PollDraft, PollEditor, PollView, RichText, SeenPeople, StickerView, namedIn } from './interactions'
import { cx } from '../ui/tw'
import { Avatar as KitAvatar, Button, EmptyState, Notice, PageHeader, Segmented, Skeleton, surface } from '../ui/kit'
import './birthday.css'

// User 03/12/2026 (ADR-0131): Bảng tin redesigned after the tz newsfeed — compact composer, reaction bar on "Thích",
// bubble comments, a side column with birthdays, newcomers and the star ranking, and "Chính thức" / "Team của tôi"
// filters. Same rules as before: audience, official posts for HR/CEO only, one reply level, no mention.
// User 04/12/2026 (ADR-0135): "Bảng điểm" look, full width, and a "Top doanh số" block on the scoreboard.
// Local Tailwind kit pass: the classes fd, fd-head, fd-seg and fd-rail stay because theme/winter.css (snowman header,
// garland on the right card) targets them; fd-compose, fd-post, fd-acts and fd-share stay for the e2e suites.
type Filter = '' | 'official' | 'team' | 'saved'
/** ADR-0195: opens a person's wall; `who` is their uuid or staff code, `greet` a text to start writing with. */
export type OpenWall = (who: string, greet?: string) => void
const nameLink = 'min-w-0 cursor-pointer truncate rounded-sm! text-left hover:underline focus-visible:underline focus-visible:outline-none!'
type AudienceValue = { company: boolean; employees: string[]; teams: string[] }

function initials(name: string) {
  return (name || 'MR').split(' ').filter(Boolean).map((part) => part[0]).join('').slice(-2).toUpperCase()
}
export function Avatar({ name, seed, small = false }: { name: string; seed?: string; small?: boolean }) {
  return <KitAvatar name={initials(name)} seed={seed || name} size={small ? 30 : 40}/>
}

function ago(value: string) {
  const minutes = Math.round((Date.now() - new Date(value).getTime()) / 60000)
  if (minutes < 1) return 'Vừa xong'
  if (minutes < 60) return `${minutes} phút trước`
  if (minutes < 24 * 60) return `${Math.round(minutes / 60)} giờ trước`
  if (minutes < 7 * 24 * 60) return `${Math.round(minutes / 1440)} ngày trước`
  return new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(value))
}
function bytes(value: number) {
  return value < 1024 * 1024 ? `${Math.max(1, Math.round(value / 1024))} KB` : `${(value / 1024 / 1024).toFixed(1).replace('.', ',')} MB`
}
function fileKind(name: string) { return (name.split('.').pop() || 'FILE').slice(0, 4).toUpperCase() }
function audienceLabel(value: AudienceValue, options: FeedAudienceOptions) {
  if (value.company) return 'Toàn công ty'
  const names = [...options.teams.filter((team) => value.teams.includes(team.uuid)).map((team) => `Team ${team.name}`), ...options.employees.filter((item) => value.employees.includes(item.uuid)).map((item) => item.display_name)]
  return names.length ? (names.length > 2 ? `${names.slice(0, 2).join(', ')} +${names.length - 2}` : names.join(', ')) : 'Chọn người nhận'
}

/* class strings shared inside this screen */
export const chip = 'relative inline-flex h-8 max-w-[280px] min-w-0 cursor-pointer items-center gap-1.5 rounded-full! border border-line-2 bg-surface px-3 text-[13px] font-medium whitespace-nowrap text-ink-2 shadow-xs transition-colors hover:border-ink-3 hover:text-ink aria-expanded:border-primary aria-expanded:text-ink max-[520px]:max-w-full'
export const textArea = 'w-full resize-y rounded-xl! border border-line-2! bg-surface px-3.5 py-2.5 text-[14.5px] leading-relaxed text-ink shadow-xs outline-none! placeholder:text-ink-3 focus:border-primary! focus:shadow-ring'
const pillInput = 'h-9 min-w-0 flex-1 rounded-full! border border-transparent! bg-surface-2 px-3.5 text-[13.5px] text-ink outline-none! ring-1 ring-line ring-inset placeholder:text-ink-3 focus:border-primary! focus:bg-surface focus:shadow-ring'
const railHead = 'mb-2 flex items-center gap-2 text-[14px] font-semibold text-ink'

// User 04/12/2026: the recipient picker is a grouped list like a dropdown — "Team tôi" (my Team and its people) and
// "Toàn công ty" (everyone, other Teams; other people appear when searching). Server rules are unchanged.
type Allowed = { company: boolean; employees: Set<string>; teams: Set<string> }
function AudiencePicker({ options, value, onChange, allowed, meUuid }: { options: FeedAudienceOptions; value: AudienceValue; onChange: (value: AudienceValue) => void; allowed?: Allowed; meUuid?: string }) {
  const [query, setQuery] = useState('')
  const term = query.trim().toLocaleLowerCase('vi')
  const myTeam = options.employees.find((item) => item.uuid === meUuid)?.team_uuid ?? null
  const teamOk = (uuid: string) => !allowed || allowed.teams.has(uuid)
  const personOk = (uuid: string) => uuid !== meUuid && (!allowed || allowed.employees.has(uuid))
  const match = (text: string) => !term || text.toLocaleLowerCase('vi').includes(term)
  const companyOk = !allowed || allowed.company
  const team = myTeam && teamOk(myTeam) ? options.teams.find((item) => item.uuid === myTeam) : undefined
  const teammates = options.employees.filter((item) => myTeam && item.team_uuid === myTeam && personOk(item.uuid) && match(`${item.display_name} ${item.employee_code}`))
  const otherTeams = options.teams.filter((item) => item.uuid !== myTeam && teamOk(item.uuid) && match(item.name))
  // User 09/12/2026: anyone can be picked one by one, not only after typing a name — "Cá nhân" lists everyone else.
  const others = options.employees.filter((item) => item.team_uuid !== myTeam && personOk(item.uuid) && match(`${item.display_name} ${item.employee_code} ${item.team_name ?? ''}`))
    .sort((a, b) => (a.team_name ?? '~').localeCompare(b.team_name ?? '~', 'vi') || a.display_name.localeCompare(b.display_name, 'vi'))
  const toggle = (list: string[], uuid: string) => list.includes(uuid) ? list.filter((item) => item !== uuid) : [...list, uuid]
  const pickTeam = (uuid: string) => onChange({ company: false, employees: value.employees, teams: toggle(value.teams, uuid) })
  const pickPerson = (uuid: string) => onChange({ company: false, teams: value.teams, employees: toggle(value.employees, uuid) })
  const icon = (name: 'people' | 'building', on: boolean) => <span className={cx('grid size-[30px] shrink-0 place-items-center rounded-full', on ? 'bg-primary text-white' : 'bg-surface-2 text-ink-2 ring-1 ring-line ring-inset')}><AppIcon name={name} size={15}/></span>
  const row = (key: string, selected: boolean, onPick: () => void, lead: ReactNode, label: string, hint?: string | null) =>
    <button key={key} type="button" role="option" aria-selected={selected} onClick={onPick}
      className={cx('flex min-h-[42px] w-full cursor-pointer items-center gap-2.5 rounded-lg! px-2 py-1.5 text-left text-[13.5px] text-ink transition-colors hover:bg-surface-2 focus-visible:bg-surface-2 focus-visible:outline-none!', selected ? 'bg-primary-transparent font-semibold hover:bg-primary-transparent' : 'font-medium')}>
      {lead}<span className="grid min-w-0"><span className="truncate">{label}</span>{hint && <small className="truncate text-[11.5px] font-normal text-ink-3">{hint}</small>}</span>{selected && <span className="ml-auto text-primary"><AppIcon name="check" size={16}/></span>}
    </button>
  const people = (item: FeedAudienceOptions['employees'][number], hint?: string | null) => row(item.uuid, value.employees.includes(item.uuid), () => pickPerson(item.uuid), <Avatar small name={item.display_name} seed={item.employee_code}/>, item.display_name, hint)
  const empty = !team && !teammates.length && !otherTeams.length && !others.length && !(companyOk && match('Tất cả nhân viên toàn công ty'))
  const head = 'mx-2 mt-2.5 mb-1 text-[11px] font-semibold tracking-[0.08em] text-ink-3 uppercase'
  const tip = 'mx-2 mt-1.5 mb-1 text-xs text-ink-3'
  return <div className="grid">
    <label className="relative m-2 block">
      <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-3"><AppIcon name="search" size={15}/></span>
      <input aria-label="Tìm người nhận" placeholder="Tìm Team hoặc người" value={query} onChange={(event) => setQuery(event.target.value)} className={cx(pillInput, 'w-full pl-9')}/>
    </label>
    <div className="max-h-[340px] overflow-auto overscroll-contain px-1.5 pb-1.5" role="listbox" aria-label="Người nhận" aria-multiselectable="true">
      {(team || teammates.length > 0) && <div role="group" aria-label="Team tôi"><p className={head}>Team tôi</p>
        {team && match(team.name) && row(team.uuid, value.teams.includes(team.uuid), () => pickTeam(team.uuid), icon('people', value.teams.includes(team.uuid)), `Cả Team ${team.name}`)}
        {teammates.map((item) => people(item))}
      </div>}
      <div role="group" aria-label="Toàn công ty"><p className={head}>Toàn công ty</p>
        {companyOk && match('Tất cả nhân viên toàn công ty') && row('company', value.company, () => onChange({ company: !value.company, employees: [], teams: [] }), icon('building', value.company), 'Tất cả nhân viên')}
        {otherTeams.map((item) => row(item.uuid, value.teams.includes(item.uuid), () => pickTeam(item.uuid), icon('people', value.teams.includes(item.uuid)), `Team ${item.name}`))}
      </div>
      {others.length > 0 && <div role="group" aria-label="Cá nhân"><p className={head}>Cá nhân</p>
        {others.map((item) => people(item, item.team_name ?? 'Chưa vào Team'))}
      </div>}
      {empty && <p className={tip}>Không tìm thấy “{query.trim()}”.</p>}
    </div>
  </div>
}

const act = 'inline-flex h-8 cursor-pointer items-center gap-1 rounded-full! pr-2.5 pl-1 text-[13px] font-semibold text-ink-3 transition-colors hover:text-ink disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none! focus-visible:shadow-ring aria-expanded:text-ink'
const actIcon = 'grid size-8 place-items-center rounded-full transition-colors'

function ReactionButton({ mine, disabled, onPick, count = 0, summary = '', mini = false }: { mine: ReactionKind | null; disabled: boolean; onPick: (kind: ReactionKind | null) => void; count?: number; summary?: string; mini?: boolean }) {
  const [open, setOpen] = useState(false)
  const timer = useRef<number | undefined>(undefined)
  const held = useRef(false)
  const box = useRef<HTMLDivElement>(null)
  const current = reactionOf(mine)
  const show = () => { window.clearTimeout(timer.current); setOpen(true) }
  const hide = () => { window.clearTimeout(timer.current); timer.current = window.setTimeout(() => setOpen(false), 250) }
  useEffect(() => () => window.clearTimeout(timer.current), [])
  // On a phone: a tap is "Thích", holding opens the five feelings, a tap elsewhere closes them.
  useEffect(() => {
    if (!open) return
    const away = (event: PointerEvent) => { if (!box.current?.contains(event.target as Node)) setOpen(false) }
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
  }, [open])
  const press = { onPointerDown: (event: React.PointerEvent) => { held.current = false; if (event.pointerType === 'mouse') return; window.clearTimeout(timer.current); timer.current = window.setTimeout(() => { held.current = true; setOpen(true) }, 350) },
    onPointerUp: (event: React.PointerEvent) => { if (event.pointerType !== 'mouse') window.clearTimeout(timer.current) }, onPointerCancel: () => window.clearTimeout(timer.current), onContextMenu: (event: React.MouseEvent) => { if (held.current) event.preventDefault() },
    onClick: () => { if (held.current) { held.current = false; return } setOpen(false); onPick(current ? null : 'like') } }
  return <div ref={box} className="relative select-none [-webkit-touch-callout:none]" onPointerEnter={(event) => { if (event.pointerType === 'mouse') show() }} onPointerLeave={(event) => { if (event.pointerType === 'mouse') hide() }}>
    {open && <div className={cx('absolute -left-1 z-[6] flex', mini ? 'bottom-6' : 'bottom-10', ' animate-pop-in gap-0.5 rounded-full border border-line bg-surface px-1.5 py-1 shadow-pop')} role="group" aria-label="Chọn cảm xúc">{reactions.map((item) =>
      <button key={item.value} type="button" aria-pressed={mine === item.value} disabled={disabled} onClick={() => { setOpen(false); onPick(mine === item.value ? null : item.value) }}
        className="group/emo grid min-w-[52px] cursor-pointer justify-items-center gap-px rounded-xl! py-0.5 aria-pressed:bg-primary-transparent max-[520px]:min-w-11">
        <span aria-hidden="true" className="text-[22px] leading-[30px] transition-transform duration-150 group-hover/emo:-translate-y-[3px] group-hover/emo:scale-110">{item.emoji}</span><small className="text-[10.5px] font-medium whitespace-nowrap text-ink-3">{item.label}</small>
      </button>)}</div>}
    {mini ? <button type="button" className={cx('cursor-pointer text-[11.5px] font-semibold text-ink-3 hover:text-ink disabled:opacity-50', current && 'text-primary hover:text-primary')} disabled={disabled} {...press}>{current ? current.label : 'Thích'}</button> : <button type="button" className={cx(act, current && 'text-primary hover:text-primary')} disabled={disabled} aria-label={current ? `Bỏ cảm xúc ${current.label}` : 'Thích'} title={summary || undefined} {...press} onKeyDown={(event) => { if (event.key === 'ArrowUp') show() }}>
      <span className={cx(actIcon, current ? 'bg-primary-transparent' : 'hover:bg-surface-2')}>{current ? <span className="text-[17px] leading-none" aria-hidden="true">{current.emoji}</span> : <AppIcon name="thumb" size={18}/>}</span>{count > 0 && <span className="tabular-nums">{count}</span>}
    </button>}
  </div>
}

function CommentItem({ post, comment, people: colleagues, onRefresh, onOpenWall, depth = 0, root, meUuid }: { meUuid?: string; post: FeedPost; comment: FeedComment; people: Person[]; onRefresh: () => Promise<void>; onOpenWall?: OpenWall; depth?: number; root?: string }) {
  const [replying, setReplying] = useState(false)
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [people, setPeople] = useState(false)
  const total = Object.values(comment.reaction_summary.counts).reduce((sum, value) => sum + value, 0)
  const [error, setError] = useState('')
  const [photo, setPhoto] = useState(false)
  const author = colleagues.find((item) => item.employee_code === comment.author_code)
  async function run(action: () => Promise<unknown>) { setBusy(true); setError(''); try { await action(); await onRefresh(); return true } catch (reason) { setError(reason instanceof Error ? reason.message : 'Không thực hiện được.'); return false } finally { setBusy(false) } }
  async function sendReply(draft: CommentDraft) { const sent = await run(() => api.commentPost(post.uuid, draft, root ?? comment.uuid)); if (sent) setReplying(false); return sent }
  const meta = 'cursor-pointer text-[11.5px] font-semibold text-ink-3 hover:text-ink disabled:cursor-not-allowed disabled:opacity-50'
  return <div className={cx('flex items-start gap-2', depth > 0 && 'mt-2')}>
    <Avatar small name={comment.author_name} seed={comment.author_code}/>
    <div className="min-w-0 flex-1">
      <div className="inline-block max-w-full rounded-2xl rounded-tl-md bg-surface-2 px-3 py-1.5 ring-1 ring-line ring-inset">{onOpenWall && comment.author_code ? <button type="button" className={cx(nameLink, 'block text-[12.5px] font-semibold text-ink')} onClick={() => onOpenWall(comment.author_code)}>{comment.author_name}</button> : <b className="block text-[12.5px] font-semibold text-ink">{comment.author_name}</b>}{(comment.deleted_at || comment.content) && <p className={cx('text-[13.5px] break-words whitespace-pre-wrap', comment.deleted_at ? 'text-ink-3 italic' : 'text-ink-2')}>{comment.deleted_at ? 'Bình luận đã bị xóa.' : <RichText text={comment.content} mentions={comment.mentions} onOpenWall={onOpenWall}/>}</p>}</div>
      {!comment.deleted_at && comment.sticker && <div className="mt-1"><StickerView id={comment.sticker}/></div>}
      {!comment.deleted_at && comment.photo_url && <button type="button" aria-label="Xem ảnh trong bình luận" className="mt-1 block w-fit max-w-full cursor-zoom-in overflow-hidden rounded-xl! border border-line p-0" onClick={() => setPhoto(true)}><img src={comment.photo_url} alt="Ảnh trong bình luận" loading="lazy" className="block max-h-56 max-w-full"/></button>}
      {photo && comment.photo_url && <Viewer images={[{ uuid: comment.uuid, original_name: 'Ảnh trong bình luận', content_type: 'image/jpeg', size: 0, download_url: comment.photo_url }]} start={0} onClose={() => setPhoto(false)}/>}
      {error && <p role="alert" className="mt-1 text-[12.5px] text-danger">{error}</p>}
      {!comment.deleted_at && <div className="mt-1 ml-2.5 flex items-center gap-3 text-[11.5px] text-ink-3">
        <ReactionButton mini mine={comment.reaction_summary.mine} disabled={busy} onPick={(kind) => void run(() => api.reactComment(comment.uuid, kind))}/>
        {total > 0 && <button type="button" className={cx(meta, 'inline-flex items-center gap-1')} aria-label={`Xem ${total} người đã thả cảm xúc`} onClick={() => setPeople(true)}><span aria-hidden="true">{reactions.filter((item) => comment.reaction_summary.counts[item.value] > 0).map((item) => item.emoji).join('')}</span><span className="tabular-nums">{total}</span></button>}
        {<button type="button" className={meta} onClick={() => setReplying((value) => !value)}>Trả lời</button>}
        {comment.can_delete && <button type="button" className={cx(meta, 'hover:text-danger')} disabled={busy} onClick={() => setConfirming(true)}>Xóa</button>}
        <span>{ago(comment.created_at)}</span>
      </div>}
      {replying && <div className="mt-1.5 w-[min(460px,100%)]"><CommentBox autoFocus label="Viết trả lời" replyTo={depth > 0 && author?.uuid !== meUuid ? author : undefined} people={colleagues} busy={busy} onSend={sendReply}/></div>}
      {comment.replies.map((reply) => <CommentItem key={reply.uuid} post={post} comment={reply} people={colleagues} meUuid={meUuid} root={comment.uuid} onRefresh={onRefresh} onOpenWall={onOpenWall} depth={1}/>)}
    </div>
    {people && <ReactionPeople load={() => api.commentReactions(comment.uuid)} onClose={() => setPeople(false)}/>}
    {confirming && <ConfirmDialog title="Xóa bình luận?" message="Bình luận sẽ hiện là “Bình luận đã bị xóa” với mọi người." confirmLabel="Xóa bình luận" busy={busy} onCancel={() => setConfirming(false)} onConfirm={() => void run(() => api.deleteFeedComment(comment.uuid)).finally(() => setConfirming(false))}/>}
  </div>
}

export function PostCard({ post, options, me, meUuid, onRefresh, onReload = onRefresh, onOpenWall, onWall, inViewer = false }: { inViewer?: boolean; /** the whole list again, when the order or the list itself changes */ onReload?: () => Promise<void>; post: FeedPost; options: FeedAudienceOptions; me: string; meUuid?: string; onRefresh: () => Promise<void>; onOpenWall?: OpenWall; onWall?: string }) {
  const [seenOpen, setSeenOpen] = useState(false)
  const [photo, setPhoto] = useState<number | null>(null)
  const [showComments, setShowComments] = useState(false)
  const [allComments, setAllComments] = useState(false)
  const [menu, setMenu] = useState(false)
  const [people, setPeople] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(post.content)
  const [cardError, setCardError] = useState('')
  const menuRef = useRef<HTMLDivElement>(null)
  const [sharing, setSharing] = useState(false)
  const [shareText, setShareText] = useState('')
  const [shareAudience, setShareAudience] = useState<AudienceValue>({ company: post.company_scope, employees: [], teams: post.audience_teams })
  const [busy, setBusy] = useState(false)
  const commentInput = useRef<HTMLInputElement>(null)
  const allowed = useMemo(() => {
    if (post.company_scope) return { company: true, employees: new Set(options.employees.map((item) => item.uuid)), teams: new Set(options.teams.map((item) => item.uuid)) }
    const teams = new Set(post.audience_teams)
    const employees = new Set([...post.audience_employees, ...options.employees.filter((item) => item.team_uuid && teams.has(item.team_uuid)).map((item) => item.uuid)])
    return { company: false, employees, teams }
  }, [post, options])
  // Only people who can read the post are offered after "@".
  const mentionable = useMemo(() => options.employees.filter((item) => item.uuid !== meUuid && (allowed.employees.has(item.uuid) || item.uuid === post.author)), [options, allowed, meUuid, post.author])
  const counts = post.reaction_summary.counts
  const totalReactions = Object.values(counts).reduce((sum, value) => sum + value, 0)
  const top = reactions.filter((item) => counts[item.value] > 0).sort((a, b) => counts[b.value] - counts[a.value]).slice(0, 3)
  const commentCount = post.comments.reduce((sum, item) => sum + 1 + item.replies.length, 0)
  const visibleComments = allComments ? post.comments : post.comments.slice(-2)
  const open = showComments || post.comments.length > 0

  useEffect(() => {
    if (!menu) return
    const close = (event: MouseEvent) => { if (!menuRef.current?.contains(event.target as Node)) setMenu(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [menu])
  async function run(action: () => Promise<unknown>, reload = onRefresh) {
    setBusy(true); setCardError('')
    try { await action(); await reload(); return true } catch (reason) { setCardError(reason instanceof Error ? reason.message : 'Không thực hiện được.'); return false } finally { setBusy(false) }
  }
  const [picked, setPicked] = useState<Person[]>([])
  async function saveEdit() { if (await run(() => api.editFeedPost(post.uuid, draft, namedIn(draft, picked)))) setEditing(false) }
  // An official post counts as seen once its text has been on screen for a second.
  const words = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!post.unseen || !words.current) return
    let timer = 0
    const watch = new IntersectionObserver(([entry]) => {
      window.clearTimeout(timer)
      if (entry.isIntersecting && !document.hidden) timer = window.setTimeout(() => { watch.disconnect(); void api.markFeedPostSeen(post.uuid).catch(() => undefined) }, 1000)
    }, { threshold: 0.6 })
    watch.observe(words.current)
    return () => { window.clearTimeout(timer); watch.disconnect() }
  }, [post.unseen, post.uuid])
  const hasMenu = post.can_delete || post.can_edit || post.can_pin
  const photos = post.attachments.filter(isPhoto)
  const names = [...(post.reaction_summary.mine ? ['Bạn'] : []), ...(post.reaction_summary.names ?? [])].slice(0, 2)
  const others = totalReactions - names.length
  const who = names.length ? `${names.join(others > 0 ? ', ' : ' và ')}${others > 0 ? ` và ${others} người khác` : ''}` : ''
  async function submitShare() { if (await run(() => api.sharePost(post.uuid, { content: shareText, company_scope: shareAudience.company, employee_uuids: shareAudience.employees, team_uuids: shareAudience.teams }), onReload)) { setSharing(false); setShareText('') } }

  const wallOwner = post.wall_owner ?? null
  const audienceText = wallOwner ? `Trên trang của ${wallOwner.name}` : post.company_scope ? 'Toàn công ty' : [...post.audience_team_names.map((name) => `Team ${name}`), ...post.audience_employee_names].join(', ')
  const reactionSummary = reactions.filter((item) => counts[item.value] > 0).map((item) => `${item.emoji} ${counts[item.value]}`).join('  ')
  const menuItem = 'flex h-9 w-full cursor-pointer items-center gap-2.5 rounded-lg! px-2.5 text-[13.5px] font-medium whitespace-nowrap text-ink-2 hover:bg-surface-2 hover:text-ink disabled:cursor-not-allowed disabled:opacity-50'

  return <article className={cx('fd-post', inViewer ? 'bg-surface' : surface, 'px-4 pt-3.5 pb-1 max-[520px]:px-3.5 max-[520px]:pt-3', post.is_official && 'ring-1 ring-primary/25', post.pinned && 'border-warning/40')} aria-label={`Bài của ${post.author_name}`}>
    {(post.pinned || post.is_official) && <p className="mb-2 ml-[52px] flex flex-wrap items-center gap-2 max-[520px]:ml-[46px]">
      {post.pinned && <span className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-warning"><AppIcon name="pin" size={14}/>Bài được ghim</span>}
      {post.is_official && <span className="inline-flex h-[22px] items-center gap-1 rounded-full bg-primary px-2.5 text-xs font-semibold text-white"><AppIcon name="bell" size={13}/>Thông báo chính thức</span>}
    </p>}
    <div className="grid grid-cols-[40px_minmax(0,1fr)] gap-3 max-[520px]:grid-cols-[36px_minmax(0,1fr)] max-[520px]:gap-2.5">
      {onOpenWall ? <button type="button" className="size-fit cursor-pointer rounded-full!" aria-label={`Trang của ${post.author_name}`} onClick={() => onOpenWall(post.author)}><Avatar name={post.author_name} seed={post.author_code}/></button> : <Avatar name={post.author_name} seed={post.author_code}/>}
      <div className="min-w-0">
        <header ref={words} className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <p className="flex items-baseline gap-1.5 text-[13px] whitespace-nowrap text-ink-3">{onOpenWall ? <button type="button" className={cx(nameLink, 'text-[15px] font-semibold tracking-[-0.01em] text-ink')} onClick={() => onOpenWall(post.author)}>{post.author_name}</button> : <b className="truncate text-[15px] font-semibold tracking-[-0.01em] text-ink">{post.author_name}</b>}{wallOwner && wallOwner.uuid !== post.author && wallOwner.uuid !== onWall && <><span aria-hidden="true" className="text-ink-3">▸</span><button type="button" className={cx(nameLink, 'text-[15px] font-semibold tracking-[-0.01em] text-ink')} onClick={() => onOpenWall?.(wallOwner.uuid)}>{wallOwner.name}</button></>}<span aria-hidden="true">·</span><time className="shrink-0" dateTime={post.created_at} title={new Date(post.created_at).toLocaleString('vi-VN')}>{ago(post.created_at)}</time>{post.edited_at && <span className="shrink-0" title={new Date(post.edited_at).toLocaleString('vi-VN')}>· Đã chỉnh sửa</span>}</p>
            <small className="mt-px flex items-center gap-1 text-[12.5px] text-ink-3"><AppIcon name={wallOwner ? 'profile' : post.company_scope ? 'building' : 'people'} size={13}/><span className="truncate">{audienceText}</span></small>
          </div>
          {hasMenu && <div className="relative -mt-1 -mr-1.5" ref={menuRef}>
            <Button variant="ghost" size="sm" square icon="more" aria-label="Tùy chọn bài viết" aria-expanded={menu} className="rounded-full! aria-expanded:bg-surface-2 aria-expanded:text-ink" onClick={() => setMenu((value) => !value)}/>
            {menu && <div className="absolute top-9 right-0 z-[5] min-w-[200px] animate-pop-in rounded-xl border border-line bg-surface p-1.5 shadow-pop" role="menu">
              {post.can_pin && <button type="button" role="menuitem" className={menuItem} disabled={busy} onClick={() => { setMenu(false); void run(() => api.pinFeedPost(post.uuid, !post.pinned), onReload) }}><AppIcon name="pin" size={16}/>{post.pinned ? 'Bỏ ghim' : 'Ghim bài viết'}</button>}
              {post.can_edit && <button type="button" role="menuitem" className={menuItem} disabled={busy} onClick={() => { setMenu(false); setDraft(post.content); setEditing(true) }}><AppIcon name="edit" size={16}/>Chỉnh sửa bài viết</button>}
              {post.can_delete && <button type="button" role="menuitem" className={cx(menuItem, 'text-danger! hover:bg-danger-transparent')} disabled={busy} onClick={() => { setMenu(false); setConfirming(true) }}><AppIcon name="trash" size={16}/>Xóa bài viết</button>}
            </div>}
          </div>}
        </header>
        {editing ? <div className="mt-2 grid gap-1.5">
          <div className="flex"><MentionField multiline autoFocus aria-label="Sửa nội dung bài viết" rows={Math.min(10, Math.max(3, draft.split('\n').length + 1))} value={draft} onChange={setDraft} people={mentionable} onPick={(person) => setPicked((list) => [...list, person])} className={cx(textArea, 'border-primary!')}/></div>
          <small className="text-xs text-ink-3">Chỉ sửa được chữ.</small>
          <div className="flex justify-end gap-2"><Button size="sm" disabled={busy} onClick={() => { setEditing(false); setCardError('') }}>Hủy</Button><Button size="sm" variant="primary" disabled={busy || draft.trim() === post.content} onClick={() => void saveEdit()}>{busy ? 'Đang lưu…' : 'Lưu'}</Button></div>
        </div> : post.content && <FoldText open={inViewer}><RichText text={post.content} mentions={post.mentions} onOpenWall={onOpenWall}/></FoldText>}
        {post.poll && <PollView poll={post.poll} busy={busy} onVote={(option) => void run(() => api.votePoll(post.uuid, option))}/>}
        {cardError && <div className="mt-2"><Notice>{cardError}</Notice></div>}
        {post.shared_post && <div className="mt-2.5 rounded-xl border-l-[3px] border-line-2 bg-surface-2 px-3.5 py-2.5"><b className={cx('text-[13px] font-semibold', post.shared_post.available ? 'text-ink' : 'text-ink-3')}>{post.shared_post.available ? post.shared_post.author_name : 'Nội dung gốc không còn khả dụng'}</b>{post.shared_post.content && <p className="mt-1 whitespace-pre-wrap text-ink-2">{post.shared_post.content}</p>}</div>}
        {!inViewer && <PostImages images={photos} onOpen={setPhoto}/>}
        {post.attachments.some((file) => !isPhoto(file)) && <div className="mt-2.5 flex flex-wrap gap-2">{post.attachments.filter((file) => !isPhoto(file)).map((file) => <a key={file.uuid} href={file.download_url} className="flex max-w-full min-w-0 items-center gap-2.5 rounded-xl border border-line bg-surface-2 py-2 pr-3.5 pl-2 text-ink transition-colors hover:border-line-2 hover:bg-surface"><span className="grid size-[34px] shrink-0 place-items-center rounded-lg bg-danger-transparent text-[9.5px] font-bold text-danger">{fileKind(file.original_name)}</span><span className="grid min-w-0"><b className="truncate text-[13px] font-semibold">{file.original_name}</b><small className="text-[11.5px] text-ink-3 tabular-nums">{bytes(file.size)}</small></span></a>)}</div>}
        <div className={cx('fd-acts mt-2 -ml-1 flex flex-wrap items-center gap-1', !inViewer && 'min-[621px]:flex-nowrap')}>
          <ReactionButton mine={post.reaction_summary.mine} count={totalReactions} summary={reactionSummary} disabled={busy} onPick={(kind) => run(() => api.reactPost(post.uuid, kind))}/>
          <button type="button" className={act} aria-label="Bình luận" onClick={() => { setShowComments(true); if (commentCount > 0) setAllComments(true); window.setTimeout(() => commentInput.current?.focus(), 0) }}><span className={cx(actIcon, 'hover:bg-surface-2')}><AppIcon name="comment" size={18}/></span>{commentCount > 0 && <span className="tabular-nums">{commentCount}</span>}</button>
          {!wallOwner && <button type="button" className={act} aria-label="Chia sẻ" aria-expanded={sharing} onClick={() => setSharing((value) => !value)}><span className={cx(actIcon, 'hover:bg-surface-2', sharing && 'bg-surface-2')}><AppIcon name="share" size={18}/></span></button>}
          <button type="button" className={cx(act, post.saved && 'text-primary hover:text-primary')} aria-label={post.saved ? 'Bỏ lưu' : 'Lưu bài'} title={post.saved ? 'Bỏ lưu' : 'Lưu bài'} aria-pressed={!!post.saved} disabled={busy} onClick={() => void run(() => api.saveFeedPost(post.uuid, !post.saved))}><span className={cx(actIcon, post.saved ? 'bg-primary-transparent' : 'hover:bg-surface-2')}><AppIcon name="bookmark" size={18}/></span></button>
          {post.seen && <button type="button" className={act} aria-label={`${post.seen.count} trên ${post.seen.total} người đã xem`} onClick={() => setSeenOpen(true)}><span className={cx(actIcon, 'hover:bg-surface-2')}><AppIcon name="eye" size={18}/></span><span className="tabular-nums">{post.seen.count}/{post.seen.total}</span></button>}
          {totalReactions > 0 && <button type="button" className={cx(inViewer ? 'order-first w-full' : 'max-[620px]:order-first max-[620px]:w-full min-[621px]:ml-auto', 'inline-flex min-w-0 cursor-pointer items-center rounded-full! py-1 pr-1 pl-2.5 transition-colors hover:bg-surface-2 focus-visible:shadow-ring focus-visible:outline-none!')} aria-label={`Xem ${totalReactions} người đã thả cảm xúc`} title="Xem ai đã thả cảm xúc" onClick={() => setPeople(true)}>{top.map((item) => <i key={item.value} className="-ml-1.5 grid size-[22px] place-items-center rounded-full border-2 border-surface bg-surface-2 text-xs not-italic">{item.emoji}</i>)}{who && <span className="ml-1.5 truncate text-[13px] text-ink-3">{who}</span>}</button>}
        </div>
      </div>
    </div>
    {sharing && <div className="fd-share mt-1.5 mb-2.5 ml-[52px] grid animate-pop-in gap-2.5 rounded-xl border border-line bg-surface-2 p-3 max-[520px]:ml-0">
      <div className="flex items-center justify-between"><b className="text-[13px] font-semibold text-ink">Chia sẻ trong phạm vi bài gốc</b><Button size="xs" variant="ghost" onClick={() => setSharing(false)}>Đóng</Button></div>
      <textarea aria-label="Lời dẫn khi chia sẻ" value={shareText} onChange={(event) => setShareText(event.target.value)} placeholder="Thêm lời dẫn (không bắt buộc)" className={cx(textArea, 'min-h-[60px] text-[13.5px]')}/>
      <div className="rounded-xl border border-line bg-surface"><AudiencePicker options={options} meUuid={meUuid} value={shareAudience} allowed={allowed} onChange={setShareAudience}/></div>
      <div className="flex justify-end"><Button variant="primary" size="sm" disabled={busy || (!shareAudience.company && !shareAudience.employees.length && !shareAudience.teams.length)} onClick={submitShare}>Chia sẻ</Button></div>
    </div>}
    {open && <div className="-mx-4 mt-1 grid gap-2 border-t border-line py-2.5 pr-4 pl-[68px] max-[520px]:-mx-3.5 max-[520px]:px-3.5">
      {!allComments && post.comments.length > 2 && <button type="button" className="cursor-pointer justify-self-start text-[13px] font-semibold text-ink-3 hover:text-ink hover:underline" onClick={() => setAllComments(true)}>Xem {post.comments.length - 2} bình luận trước</button>}
      {visibleComments.map((item) => <CommentItem key={item.uuid} post={post} comment={item} people={mentionable} meUuid={meUuid} onRefresh={onRefresh} onOpenWall={onOpenWall}/>)}
      <div className="flex items-center gap-2"><Avatar small name={me} seed={meUuid}/><CommentBox inputRef={commentInput} people={mentionable} busy={busy} onSend={(draft) => run(() => api.commentPost(post.uuid, draft))}/></div>
    </div>}
    {seenOpen && <SeenPeople load={() => api.feedPostSeen(post.uuid)} onRemind={() => api.remindFeedPost(post.uuid)} onClose={() => setSeenOpen(false)}/>}
    {photo !== null && <PhotoWithThread images={photos} start={photo} onClose={() => setPhoto(null)}><PostCard inViewer post={post} options={options} me={me} meUuid={meUuid} onRefresh={onRefresh} onReload={onReload} onOpenWall={onOpenWall} onWall={onWall}/></PhotoWithThread>}
    {people && <ReactionPeople load={() => api.postReactions(post.uuid)} onClose={() => setPeople(false)}/>}
    {confirming && <ConfirmDialog title="Xóa bài viết?" message="Bài viết, bình luận và tệp đính kèm sẽ bị ẩn khỏi Bảng tin của mọi người." confirmLabel="Xóa bài viết" busy={busy} onCancel={() => setConfirming(false)} onConfirm={() => void run(() => api.deleteFeedPost(post.uuid)).finally(() => setConfirming(false))}/>}
  </article>
}

function RankNumber({ rank }: { rank: number }) {
  return <span className={cx('w-6 shrink-0 text-center leading-none font-semibold tabular-nums', rank === 1 ? 'text-[22px] text-warning' : rank <= 3 ? 'text-[19px] text-ink-2' : 'text-[16px] text-ink-3')}>{rank}</span>
}

/**
 * User 16/12/2026: "ghi nhận nhiều sao thì chỉ lấy 3 người cao nhất (không tính MRE0, MRE001 và MRE002)". The company
 * accounts are left out before ranking, so the three shown are numbered 1–3 (equal stars share a number).
 */
const STAR_RAIL_SKIP = new Set(['MRE0', 'MRE00', 'MRE000', 'MRE001', 'MRE002'])
function topStars(rows: LeaderboardRow[]): LeaderboardRow[] {
  const kept = rows.filter(row => !STAR_RAIL_SKIP.has((row.employee_code || '').trim().toUpperCase())).sort((a, b) => b.stars - a.stars).slice(0, 3)
  return kept.map((row, i) => ({ ...row, rank: i > 0 && row.stars === kept[i - 1].stars ? kept.findIndex(r => r.stars === row.stars) + 1 : i + 1 }))
}

function SideColumn({ highlights, ranking, sales, onGreet, onOpenWall }: { highlights: FeedHighlights | null; ranking: LeaderboardRow[] | null; sales: TopSeller[] | 'loading' | null; onGreet: (text: string) => void; onOpenWall?: OpenWall }) {
  const month = new Date().getMonth() + 1
  const ddmm = (day: number, monthValue: number) => `${String(day).padStart(2, '0')}/${String(monthValue).padStart(2, '0')}`
  // User 16/12/2026: "hôm nay" is the viewer's computer date, not the server's; those people go first, framed.
  const now = new Date()
  const isToday = (person: { day: number; month: number }) => person.day === now.getDate() && person.month === now.getMonth() + 1
  const today = highlights?.birthdays.filter(isToday) ?? []
  const later = highlights?.birthdays.filter((person) => !isToday(person)) ?? []
  // Desktop: one card, sections split by hairlines. Below 1100px: a row of cards that scrolls sideways above the feed.
  const section = 'min-w-0 px-4 pt-3.5 pb-3 [&+&]:border-t [&+&]:border-line max-[1100px]:flex-[0_0_min(300px,86%)] max-[1100px]:snap-start max-[1100px]:rounded-card max-[1100px]:border max-[1100px]:border-line max-[1100px]:bg-surface max-[1100px]:shadow-card'
  const em = 'ml-auto text-xs font-medium text-ink-3 not-italic'
  const ico = (name: 'cake' | 'sparkle' | 'star' | 'trend', tone: string) => <span className={cx('grid size-7 place-items-center rounded-lg', tone)}><AppIcon name={name} size={15}/></span>
  const loading = <div className="grid gap-2.5 py-1">{[0, 1].map((key) => <span key={key} className="flex items-center gap-2.5"><Skeleton className="size-[30px] rounded-full"/><span className="grid flex-1 gap-1.5"><Skeleton className="h-3 w-2/3"/><Skeleton className="h-2.5 w-1/3"/></span></span>)}<span className="sr-only">Đang tải…</span></div>
  const empty = (text: string) => <p className="pt-0.5 pb-1 text-[13px] text-ink-3">{text}</p>
  const person = (key: string, name: string, seed: string, hint: ReactNode, lead?: ReactNode, end?: ReactNode) =>
    <div className="flex items-center gap-2.5 py-1.5" key={key}>{lead}<Avatar small name={name} seed={seed}/><div className="grid min-w-0 flex-1">{onOpenWall ? <button type="button" className={cx(nameLink, 'text-[13.5px] font-semibold text-ink')} onClick={() => onOpenWall(seed)}>{name}</button> : <b className="truncate text-[13.5px] font-semibold text-ink">{name}</b>}{hint && <small className="truncate text-xs text-ink-3">{hint}</small>}</div>{end}</div>
  return <aside className={cx('fd-rail sticky top-[calc(var(--clean-bar,48px)+16px)] grid min-w-0', surface, 'py-1 max-[1100px]:static max-[1100px]:order-first max-[1100px]:flex max-[1100px]:snap-x max-[1100px]:snap-mandatory max-[1100px]:gap-2.5 max-[1100px]:overflow-x-auto max-[1100px]:rounded-none max-[1100px]:border-0 max-[1100px]:bg-transparent max-[1100px]:p-0 max-[1100px]:pb-1 max-[1100px]:shadow-none')} aria-label="Tin nhanh"><ChristmasFrame />
    <section className={section} aria-label="Sinh nhật">
      <h2 className={railHead}>{ico('cake', 'bg-pink-transparent text-pink')}Sinh nhật<em className={em}>Tháng {month}</em></h2>
      {!highlights ? loading : highlights.birthdays.length === 0 ? empty('Tháng này chưa có sinh nhật.') : <>
        {today.map((item) => <div className="bd-today mt-2.5 mb-2 px-2.5 py-2" key={item.employee_uuid} data-testid="birthday-today">
          <div className="flex items-center gap-2.5">
            <Avatar small name={item.display_name} seed={item.employee_uuid}/>
            <div className="grid min-w-0 flex-1">{onOpenWall ? <button type="button" className={cx(nameLink, 'text-[13.5px] font-semibold text-ink')} onClick={() => onOpenWall(item.employee_uuid)}>{item.display_name}</button> : <b className="truncate text-[13.5px] font-semibold text-ink">{item.display_name}</b>}<small className="truncate text-xs font-semibold bd-ink">Sinh nhật hôm nay{item.team_name ? ` · Team ${item.team_name}` : ''}</small></div>
            <span className="shrink-0 rounded-md bg-pink-transparent px-1.5 py-0.5 text-xs font-bold bd-ink tabular-nums">{ddmm(item.day, item.month)}</span>
          </div>
          <Button size="xs" variant="primary" className="mt-2 w-full rounded-full!" onClick={() => { const text = `Chúc mừng sinh nhật ${item.display_name}! 🎂`; if (onOpenWall) onOpenWall(item.employee_uuid, text); else onGreet(text) }}>Chúc mừng sinh nhật</Button>
        </div>)}
        {later.map((item) => person(item.employee_uuid, item.display_name, item.employee_uuid, item.team_name ? `Team ${item.team_name}` : '', undefined, <span className="shrink-0 rounded-md bg-surface-2 px-1.5 py-0.5 text-xs font-semibold text-ink-2 tabular-nums ring-1 ring-line ring-inset">{ddmm(item.day, item.month)}</span>))}
      </>}
    </section>
    <section className={section} aria-label="Chào mừng người mới">
      <h2 className={railHead}>{ico('sparkle', 'bg-info-transparent text-info')}Người mới<em className={em}>Mới nhất</em></h2>
      {!highlights ? loading : highlights.newcomers.length === 0 ? empty('Chưa có người mới.')
        : highlights.newcomers.map((item) => person(item.employee_uuid, item.display_name, item.employee_uuid, [item.job_title, item.team_name && `Team ${item.team_name}`, item.joined_on && `vào ${item.joined_on.slice(8, 10)}/${item.joined_on.slice(5, 7)}`].filter(Boolean).join(' · '), undefined,
          <Button size="xs" className="rounded-full! px-3" onClick={() => onGreet(`Chào mừng ${item.display_name}${item.team_name ? ` đến với Team ${item.team_name}` : ''}! 👋`)}>Chào</Button>))}
    </section>
    {/* ADR-0159 (user 16/12/2026): "Ngôi sao tháng" = most stars received this month (gifts and HR/CEO grants). */}
    {ranking && <section className={section} aria-label="Ngôi sao tháng">
      <h2 className={railHead}>{ico('star', 'bg-warning-transparent text-warning')}Ngôi sao tháng<em className={em}>Tháng {month}</em></h2>
      {topStars(ranking).length === 0 ? empty('Tháng này chưa ai được tặng sao.')
        : topStars(ranking).map((row) => person(row.employee_uuid, row.display_name || row.employee_code, row.employee_uuid, row.team_name ? `Team ${row.team_name}` : 'Chưa vào Team', <RankNumber rank={row.rank}/>,
          <span className="inline-flex shrink-0 items-center gap-1 text-[13px] font-semibold text-warning tabular-nums" aria-label={`${row.stars} sao`}><svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/></svg>{row.stars}</span>))}
    </section>}
    {sales && <section className={section} aria-label="Top doanh số">
      <h2 className={railHead}>{ico('trend', 'bg-success-transparent text-success')}Top doanh số<em className={em}>Tháng {month}</em></h2>
      {sales === 'loading' ? loading : sales.length === 0 ? empty('Tháng này chưa có doanh số Ads.')
        : sales.map((row) => person(row.employee_uuid, row.display_name || row.employee_code, row.employee_uuid, row.team_name ? `Team ${row.team_name}` : 'Chưa vào Team', <RankNumber rank={row.rank}/>,
          row.sales_tier ? <span className="shrink-0 text-[13px] font-semibold text-success tabular-nums">{tierLabel(row.sales_tier)}</span> : undefined))}
    </section>}
  </aside>
}

export function PostSkeleton() {
  return <div className={cx(surface, 'grid gap-3 p-5')} aria-hidden="true">
    <span className="flex items-center gap-3"><Skeleton className="size-10 rounded-full"/><span className="grid flex-1 gap-1.5"><Skeleton className="h-3.5 w-48 max-w-full"/><Skeleton className="h-2.5 w-24"/></span></span>
    <Skeleton className="ml-[52px] h-3 w-[70%]"/><Skeleton className="ml-[52px] h-3 w-[45%]"/>
  </div>
}

export function FeedWorkspace({ session, onOpenWall }: { session: Session; onOpenWall?: OpenWall }) {
  const [posts, setPosts] = useState<FeedPost[]>([])
  const [next, setNext] = useState<number | null>(null)
  const [filter, setFilter] = useState<Filter>('')
  const [options, setOptions] = useState<FeedAudienceOptions>({ employees: [], teams: [] })
  const [highlights, setHighlights] = useState<FeedHighlights | null>(null)
  const [ranking, setRanking] = useState<LeaderboardRow[] | null>(null)
  const [sales, setSales] = useState<TopSeller[] | 'loading' | null>(null)
  const [audience, setAudience] = useState<AudienceValue>({ company: true, employees: [], teams: [] })
  const [picking, setPicking] = useState(false)
  const [writing, setWriting] = useState(false)
  const [content, setContent] = useState('')
  const [official, setOfficial] = useState(false)
  const [files, setFiles] = useState<File[]>([])
  const [poll, setPoll] = useState<PollDraft | null>(null)
  const [picked, setPicked] = useState<Person[]>([])
  // Offered after "@": whoever the chosen recipients include.
  const mentionable = useMemo(() => options.employees.filter((item) => item.uuid !== session.employee_uuid && (audience.company || audience.employees.includes(item.uuid) || (!!item.team_uuid && audience.teams.includes(item.team_uuid)))), [options, audience, session.employee_uuid])
  // Ctrl+V / dán ảnh từ clipboard (ảnh chụp màn hình, ảnh copy) vào bài viết; tối đa 5 tệp như nút "Ảnh / tệp".
  function pasteImages(event: React.ClipboardEvent) {
    const items = Array.from(event.clipboardData?.items ?? []).filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
    if (!items.length) return
    event.preventDefault()
    const stamp = Date.now()
    const pasted = items.map((item, i) => {
      const file = item.getAsFile()
      if (!file) return null
      const ext = (file.type.split('/')[1] || 'png').replace('jpeg', 'jpg')
      return new File([file], `anh-dan-${stamp}-${i + 1}.${ext}`, { type: file.type, lastModified: stamp + i })
    }).filter((file): file is File => !!file)
    setFiles((current) => [...current, ...pasted].slice(0, 5))
    setWriting(true)
  }
  const [loading, setLoading] = useState(true)
  const [publishing, setPublishing] = useState(false)
  const [error, setError] = useState('')
  const fileInput = useRef<HTMLInputElement>(null)
  const pickerRef = useRef<HTMLDivElement>(null)
  const composerText = useRef<HTMLTextAreaElement>(null)
  const capabilities = session.capabilities ?? []
  const canPost = capabilities.includes('feed_domain.add_post')
  const canOfficial = capabilities.includes('feed_domain.publish_official_post')
  const canSeeRanking = capabilities.includes('rewards_domain.view_rewards')
  const me = session.display_name ?? 'Bạn'

  const loadPosts = useCallback(async (which: Filter, page = 1) => {
    const result = await api.feedPosts(page, which)
    setPosts((current) => page === 1 ? result.results : [...current, ...result.results])
    setNext(result.next ? page + 1 : null)
  }, [])
  const refresh = useCallback(async () => {
    setError('')
    try { await loadPosts(filter) } catch (reason) { setError(reason instanceof Error ? reason.message : 'Không tải được Bảng tin.') }
  }, [filter, loadPosts])

  // One card changed: read that post again and keep the place in the list. Gone (deleted, or no longer mine to read): drop it.
  const refreshPost = useCallback(async (uuid: string) => {
    try { const fresh = await api.feedPost(uuid); setPosts((current) => filter === 'saved' && !fresh.saved ? current.filter((item) => item.uuid !== uuid) : current.map((item) => item.uuid === uuid ? fresh : item)) }
    catch (reason) { if ((reason as { status?: number }).status === 404) setPosts((current) => current.filter((item) => item.uuid !== uuid)); else throw reason }
  }, [filter])

  useEffect(() => {
    let alive = true
    api.feedPosts(1, filter)
      .then((result) => { if (alive) { setPosts(result.results); setNext(result.next ? 2 : null) } })
      .catch((reason) => { if (alive) setError(reason instanceof Error ? reason.message : 'Không tải được Bảng tin.') })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [filter])
  useEffect(() => {
    // The side column never blocks the feed: each part fails on its own.
    api.feedAudience().then(setOptions).catch(() => undefined)
    api.feedHighlights().then(setHighlights).catch(() => setHighlights({ birthdays: [], newcomers: [] }))
    if (canSeeRanking) api.leaderboard('month').then(setRanking).catch(() => setRanking(null))
  }, [canSeeRanking])
  const viewer = session.username ?? ''
  const feedShown = !loading
  const salesAsked = useRef(false)
  useEffect(() => {
    // Asked once, only after the posts are on screen; a failure hides the block instead of showing an error.
    if (!canSeeRanking || !feedShown || salesAsked.current) return
    salesAsked.current = true
    loadTopSales(viewer).then(setSales).catch(() => setSales(null))
  }, [canSeeRanking, feedShown, viewer])

  useEffect(() => {
    if (!picking) return
    const close = (event: MouseEvent) => { if (!pickerRef.current?.contains(event.target as Node)) setPicking(false) }
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setPicking(false) }
    document.addEventListener('mousedown', close); document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', onKey) }
  }, [picking])
  function startWriting(text = '') {
    setWriting(true)
    if (text) setContent(text)
    window.setTimeout(() => { composerText.current?.focus(); composerText.current?.scrollIntoView({ block: 'center', behavior: 'smooth' }) }, 0)
  }
  function resetComposer() {
    setContent(''); setFiles([]); setOfficial(false); setWriting(false); setPicking(false); setPoll(null); setPicked([])
    setAudience({ company: true, employees: [], teams: [] })
    if (fileInput.current) fileInput.current.value = ''
  }
  async function publish() {
    setPublishing(true); setError('')
    try {
      await api.createFeedPost({ content, company_scope: audience.company, employee_uuids: audience.employees, team_uuids: audience.teams, is_official: official, attachments: files, mentions: namedIn(content, picked), poll: poll ? { ...poll, options: poll.options.map((item) => item.trim()).filter(Boolean) } : undefined })
      resetComposer()
      await refresh()
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Không đăng được bài viết.') }
    finally { setPublishing(false) }
  }

  // New posts wait behind a button instead of pushing the page while someone is reading.
  const [fresh, setFresh] = useState(0)
  const newest = filter === 'saved' ? '' : posts.reduce((latest, item) => !latest || new Date(item.created_at) > new Date(latest) ? item.created_at : latest, '')
  useEffect(() => {
    setFresh(0)
    if (!newest) return
    const timer = window.setInterval(() => {
      if (document.hidden) return
      api.feedFresh(newest, filter).then((result) => setFresh(result.count)).catch(() => undefined)
    }, 60000)
    return () => window.clearInterval(timer)
  }, [newest, filter])

  const tooBig = files.some((file) => file.size > 10 * 1024 * 1024)
  const valid = (content.trim() || files.length) && (audience.company || audience.employees.length || audience.teams.length) && files.length <= 5 && !tooBig && (!poll || (!!content.trim() && poll.options.filter((item) => item.trim()).length >= 2))
  const filters = [['', 'Tất cả'], ['official', 'Chính thức'], ['team', 'Team của tôi'], ['saved', 'Đã lưu']] as const

  return <section className="tw fd grid content-start gap-5 pb-12">
    <div className="fd-head flex flex-col justify-end">
      <PageHeader title="Bảng tin" crumbs={['MRERP', 'Bảng tin']}
        actions={<div className="fd-seg max-w-full overflow-x-auto rounded-ctl whitespace-nowrap"><Segmented<Filter> label="Lọc bài viết" value={filter} options={filters} onChange={(key) => { if (filter !== key) { setLoading(true); setFilter(key) } }}/></div>}/>
    </div>
    <div className="grid grid-cols-[minmax(0,680px)_minmax(300px,360px)] items-start justify-center gap-6 max-[1100px]:grid-cols-1 max-[1100px]:gap-4">
      <div className="grid min-w-0 gap-3.5">
        {canPost && <section className={cx('fd-compose relative grid gap-3', surface, 'p-4 max-[520px]:p-3', writing && 'ring-1 ring-primary/20')} aria-label="Đăng bài" onPaste={pasteImages}>
          <div className="flex items-start gap-3">
            <Avatar name={me} seed={session.employee_uuid}/>
            {writing ? <MentionField multiline inputRef={composerText} aria-label="Nội dung bài viết" value={content} onChange={setContent} people={mentionable} onPick={(person) => setPicked((list) => [...list, person])} placeholder="Bạn muốn chia sẻ gì? Gõ @ để nhắc tên" className={cx(textArea, 'min-h-24 animate-pop-in')}/>
              : <button type="button" className="h-10 flex-1 cursor-text rounded-full! bg-surface-2 px-4 text-left text-sm text-ink-3 ring-1 ring-line ring-inset transition-colors hover:bg-surface hover:text-ink-2" onClick={() => startWriting()}>Bạn muốn chia sẻ gì với mọi người?</button>}
          </div>
          {files.length > 0 && <div className="flex flex-wrap gap-1.5 pl-[52px] max-[520px]:pl-0">{files.map((file) => <span key={`${file.name}-${file.lastModified}`} className={cx('inline-flex h-[30px] max-w-full items-center gap-1.5 rounded-lg pr-1 pl-2.5 text-[12.5px] font-medium', file.size > 10 * 1024 * 1024 ? 'bg-danger-transparent text-danger' : 'bg-surface-2 text-ink ring-1 ring-line ring-inset')}>{isPhoto(file) ? <LocalThumb file={file}/> : <AppIcon name="paperclip" size={13}/>}<span className="truncate">{file.name}</span><small className="text-ink-3 tabular-nums">{bytes(file.size)}</small><button type="button" aria-label={`Bỏ ${file.name}`} className="grid size-[22px] cursor-pointer place-items-center rounded-full! text-ink-3 hover:bg-surface hover:text-ink" onClick={() => setFiles((current) => current.filter((item) => item !== file))}><AppIcon name="close" size={13}/></button></span>)}</div>}
          {tooBig && <p className="pl-[52px] text-[12.5px] text-danger max-[520px]:pl-0">Mỗi tệp tối đa 10 MB.</p>}
          {poll && <div className="pl-[52px] max-[520px]:pl-0"><PollEditor value={poll} onChange={setPoll} onRemove={() => setPoll(null)}/></div>}
          <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
            <label className={chip}><AppIcon name="paperclip" size={15}/>Ảnh / tệp<input ref={fileInput} type="file" multiple className="pointer-events-none absolute size-px opacity-0" accept=".jpg,.jpeg,.png,.webp,.gif,.pdf,.txt,.csv,.docx,.xlsx,.pptx,.zip" onChange={(event) => { setFiles(Array.from(event.target.files ?? []).slice(0, 5)); setWriting(true) }}/></label>
            <button type="button" className={chip} aria-pressed={!!poll} onClick={() => { setPoll((value) => value ? null : { options: ['', ''], multiple: false, days: 3 }); setWriting(true) }}><AppIcon name="chart" size={15}/>Bình chọn</button>
            <div className="relative min-w-0 max-[520px]:static" ref={pickerRef}>
              <button type="button" className={chip} aria-haspopup="listbox" aria-expanded={picking} onClick={() => { setPicking((value) => !value); setWriting(true) }}><AppIcon name={audience.company ? 'building' : 'people'} size={15}/><span className="truncate">{audienceLabel(audience, options)}</span><span className="text-ink-3"><AppIcon name="selector" size={14}/></span></button>
              {picking && <div className="absolute top-[calc(100%+6px)] left-0 z-20 w-80 animate-pop-in rounded-xl border border-line bg-surface shadow-pop max-[520px]:right-3 max-[520px]:left-3 max-[520px]:w-auto"><AudiencePicker options={options} meUuid={session.employee_uuid} value={audience} onChange={(value) => { setAudience(value); if (!value.company) setOfficial(false) }}/></div>}
            </div>
            {canOfficial && audience.company && <label className="inline-flex cursor-pointer items-center gap-1.5 text-[13px] font-medium text-ink-2"><input type="checkbox" className="size-[15px] accent-primary" checked={official} onChange={(event) => setOfficial(event.target.checked)}/>Thông báo chính thức</label>}
            <span className="ml-auto inline-flex items-center gap-1.5 max-[520px]:w-full max-[520px]:justify-end">
              {writing && <Button variant="ghost" size="sm" onClick={resetComposer}>Hủy</Button>}
              <Button variant="primary" size="sm" className="px-4" disabled={!valid || publishing} onClick={publish}>{publishing ? 'Đang đăng…' : 'Đăng bài'}</Button>
            </span>
          </div>
        </section>}
        {fresh > 0 && <Button variant="primary" size="sm" className="sticky top-[calc(var(--clean-bar,48px)+16px)] z-10 animate-pop-in justify-self-center rounded-full! px-4" onClick={() => void refresh().then(() => { setFresh(0); window.scrollTo({ top: 0, behavior: 'smooth' }) })}>{fresh} bài mới</Button>}
        {error && <Notice>{error}</Notice>}
        {loading ? <div className="grid gap-3.5" role="status"><span className="sr-only">Đang tải Bảng tin…</span><PostSkeleton/><PostSkeleton/><PostSkeleton/></div>
          : posts.length === 0 ? <div className={surface}><EmptyState icon={filter === 'official' ? 'bell' : filter === 'team' ? 'people' : 'feed'} title={filter === 'official' ? 'Chưa có thông báo chính thức' : filter === 'team' ? 'Team của bạn chưa có bài' : filter === 'saved' ? 'Chưa lưu bài nào' : 'Bảng tin đang trống'} description={filter ? 'Chọn "Tất cả" để xem mọi bài.' : undefined}/></div>
          : <div className="grid min-w-0 gap-3.5">
            {posts.map((post) => <PostCard key={post.uuid} post={post} options={options} me={me} meUuid={session.employee_uuid} onRefresh={() => refreshPost(post.uuid)} onReload={refresh} onOpenWall={onOpenWall}/>)}
            {next && <Button className="justify-self-center rounded-full! px-5" onClick={() => void loadPosts(filter, next).catch(() => setError('Không tải thêm được bài.'))}>Xem thêm bài</Button>}
          </div>}
      </div>
      <SideColumn highlights={highlights} ranking={ranking} sales={sales} onGreet={startWriting} onOpenWall={onOpenWall}/>
    </div>
  </section>
}
