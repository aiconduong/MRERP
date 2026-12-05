import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../api'
import { AppIcon } from '../components/AppIcon'
import { ConfirmDialog } from '../components/ConfirmDialog'
import type { FeedAudienceOptions, FeedComment, FeedHighlights, FeedPost, LeaderboardRow, ReactionKind, Session } from '../types'
import './feed.css'
import { ChristmasFrame } from '../components/WinterEffect'
import { loadTopSales, type TopSeller } from './topSales'

// User 03/12/2026 (ADR-0131): Bảng tin redesigned after the tz newsfeed — compact composer, reaction bar on "Thích",
// bubble comments, a side column with birthdays, newcomers and the star ranking, and "Chính thức" / "Team của tôi"
// filters. Same rules as before: audience, official posts for HR/CEO only, one reply level, no mention.
// User 04/12/2026 (ADR-0135): "Bảng điểm" look, full width, and a "Top doanh số" block on the scoreboard.
const reactions: Array<{ value: ReactionKind; label: string; emoji: string }> = [
  { value: 'like', label: 'Thích', emoji: '👍' }, { value: 'love', label: 'Yêu thích', emoji: '❤️' }, { value: 'celebrate', label: 'Chúc mừng', emoji: '🎉' },
  { value: 'support', label: 'Ủng hộ', emoji: '🤝' }, { value: 'insightful', label: 'Hữu ích', emoji: '💡' },
]
const reactionOf = (kind: ReactionKind | null) => reactions.find((item) => item.value === kind)
type Filter = '' | 'official' | 'team'
type AudienceValue = { company: boolean; employees: string[]; teams: string[] }

function initials(name: string) {
  return (name || 'MR').split(' ').filter(Boolean).map((part) => part[0]).join('').slice(-2).toUpperCase()
}
const tones = ['t1', 't2', 't3', 't4', 't5']
function tone(seed: string) { let sum = 0; for (const char of seed) sum += char.charCodeAt(0); return tones[sum % tones.length] }
function Avatar({ name, seed, small = false }: { name: string; seed?: string; small?: boolean }) {
  return <span className={`fd-av fd-av--${tone(seed || name)} ${small ? 'fd-av--sm' : ''}`} aria-hidden="true">{initials(name)}</span>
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
  const others = term ? options.employees.filter((item) => item.team_uuid !== myTeam && personOk(item.uuid) && match(`${item.display_name} ${item.employee_code} ${item.team_name ?? ''}`)) : []
  const toggle = (list: string[], uuid: string) => list.includes(uuid) ? list.filter((item) => item !== uuid) : [...list, uuid]
  const pickTeam = (uuid: string) => onChange({ company: false, employees: value.employees, teams: toggle(value.teams, uuid) })
  const pickPerson = (uuid: string) => onChange({ company: false, teams: value.teams, employees: toggle(value.employees, uuid) })
  const row = (key: string, selected: boolean, onPick: () => void, icon: ReactNode, label: string, hint?: string | null) =>
    <button key={key} type="button" role="option" aria-selected={selected} className="fd-aud__row" onClick={onPick}>
      {icon}<span className="fd-aud__name">{label}{hint && <small>{hint}</small>}</span>{selected && <AppIcon name="check"/>}
    </button>
  const people = (item: FeedAudienceOptions['employees'][number], hint?: string | null) => row(item.uuid, value.employees.includes(item.uuid), () => pickPerson(item.uuid), <Avatar small name={item.display_name} seed={item.employee_code}/>, item.display_name, hint)
  const empty = !team && !teammates.length && !otherTeams.length && !others.length && !(companyOk && match('Tất cả nhân viên toàn công ty'))
  return <div className="fd-aud">
    <label className="fd-aud__search"><AppIcon name="search"/><input aria-label="Tìm người nhận" placeholder="Tìm Team hoặc người" value={query} onChange={(event) => setQuery(event.target.value)}/></label>
    <div className="fd-aud__list" role="listbox" aria-label="Người nhận" aria-multiselectable="true">
      {(team || teammates.length > 0) && <div role="group" aria-label="Team tôi"><p className="fd-aud__head">Team tôi</p>
        {team && match(team.name) && row(team.uuid, value.teams.includes(team.uuid), () => pickTeam(team.uuid), <span className="fd-aud__ico fd-aud__ico--team"><AppIcon name="people"/></span>, `Cả Team ${team.name}`)}
        {teammates.map((item) => people(item))}
      </div>}
      <div role="group" aria-label="Toàn công ty"><p className="fd-aud__head">Toàn công ty</p>
        {companyOk && match('Tất cả nhân viên toàn công ty') && row('company', value.company, () => onChange({ company: !value.company, employees: [], teams: [] }), <span className="fd-aud__ico fd-aud__ico--all"><AppIcon name="building"/></span>, 'Tất cả nhân viên')}
        {otherTeams.map((item) => row(item.uuid, value.teams.includes(item.uuid), () => pickTeam(item.uuid), <span className="fd-aud__ico"><AppIcon name="people"/></span>, `Team ${item.name}`))}
        {others.map((item) => people(item, item.team_name ?? 'Chưa vào Team'))}
        {!term && <p className="fd-aud__tip">Gõ tên để gửi cho người ở Team khác.</p>}
      </div>
      {empty && <p className="fd-aud__tip">Không tìm thấy “{query.trim()}”.</p>}
    </div>
  </div>
}

function ReactionButton({ mine, disabled, onPick, count = 0, summary = '' }: { mine: ReactionKind | null; disabled: boolean; onPick: (kind: ReactionKind | null) => void; count?: number; summary?: string }) {
  const [open, setOpen] = useState(false)
  const timer = useRef<number | undefined>(undefined)
  const current = reactionOf(mine)
  const show = () => { window.clearTimeout(timer.current); setOpen(true) }
  const hide = () => { window.clearTimeout(timer.current); timer.current = window.setTimeout(() => setOpen(false), 250) }
  useEffect(() => () => window.clearTimeout(timer.current), [])
  return <div className="fd-react" onMouseEnter={show} onMouseLeave={hide}>
    {open && <div className="fd-react__bar" role="group" aria-label="Chọn cảm xúc">{reactions.map((item) => <button key={item.value} aria-pressed={mine === item.value} disabled={disabled} onClick={() => { setOpen(false); onPick(mine === item.value ? null : item.value) }}><span aria-hidden="true">{item.emoji}</span><small>{item.label}</small></button>)}</div>}
    <button className={`fd-act fd-act--like ${current ? 'fd-act--on' : ''}`} disabled={disabled} aria-label={current ? `Bỏ cảm xúc ${current.label}` : 'Thích'} title={summary || undefined} onClick={() => onPick(current ? null : 'like')} onFocus={show} onBlur={hide}>
      <span className="fd-act__ico">{current ? <span className="fd-act__emoji" aria-hidden="true">{current.emoji}</span> : <AppIcon name="thumb"/>}</span>{count > 0 && <span className="fd-act__n">{count}</span>}
    </button>
  </div>
}

function CommentItem({ post, comment, onRefresh, depth = 0 }: { post: FeedPost; comment: FeedComment; onRefresh: () => Promise<void>; depth?: number }) {
  const [replying, setReplying] = useState(false)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const mine = reactionOf(comment.reaction_summary.mine)
  const total = Object.values(comment.reaction_summary.counts).reduce((sum, value) => sum + value, 0)
  async function run(action: () => Promise<unknown>) { setBusy(true); try { await action(); await onRefresh() } finally { setBusy(false) } }
  async function sendReply() { if (!text.trim()) return; await run(() => api.commentPost(post.uuid, text, comment.uuid)); setText(''); setReplying(false) }
  return <div className={`fd-cm ${depth ? 'fd-cm--reply' : ''}`}>
    <Avatar small name={comment.author_name} seed={comment.author_code}/>
    <div className="fd-cm__main">
      <div className={`fd-bubble ${comment.deleted_at ? 'fd-bubble--gone' : ''}`}><b>{comment.author_name}</b><p>{comment.deleted_at ? 'Bình luận đã bị xóa.' : comment.content}</p></div>
      {!comment.deleted_at && <div className="fd-cm__meta">
        <button className={mine ? 'on' : ''} disabled={busy} onClick={() => run(() => api.reactComment(comment.uuid, mine ? null : 'like'))}>{mine ? mine.label : 'Thích'}{total ? ` · ${total}` : ''}</button>
        {depth === 0 && <button onClick={() => setReplying((value) => !value)}>Trả lời</button>}
        {comment.can_delete && <button className="danger" disabled={busy} onClick={() => setConfirming(true)}>Xóa</button>}
        <span>{ago(comment.created_at)}</span>
      </div>}
      {replying && <div className="fd-cin fd-cin--reply"><input autoFocus aria-label="Viết trả lời" value={text} onChange={(event) => setText(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') void sendReply() }} placeholder="Viết trả lời…"/><button disabled={busy || !text.trim()} onClick={sendReply}>Gửi</button></div>}
      {comment.replies.map((reply) => <CommentItem key={reply.uuid} post={post} comment={reply} onRefresh={onRefresh} depth={1}/>)}
    </div>
    {confirming && <ConfirmDialog title="Xóa bình luận?" message="Bình luận sẽ hiện là “Bình luận đã bị xóa” với mọi người." confirmLabel="Xóa bình luận" busy={busy} onCancel={() => setConfirming(false)} onConfirm={() => void run(() => api.deleteFeedComment(comment.uuid)).finally(() => setConfirming(false))}/>}
  </div>
}

function PostCard({ post, options, me, meUuid, onRefresh }: { post: FeedPost; options: FeedAudienceOptions; me: string; meUuid?: string; onRefresh: () => Promise<void> }) {
  const [comment, setComment] = useState('')
  const [showComments, setShowComments] = useState(false)
  const [allComments, setAllComments] = useState(false)
  const [menu, setMenu] = useState(false)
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
  async function run(action: () => Promise<unknown>) {
    setBusy(true); setCardError('')
    try { await action(); await onRefresh(); return true } catch (reason) { setCardError(reason instanceof Error ? reason.message : 'Không thực hiện được.'); return false } finally { setBusy(false) }
  }
  async function saveEdit() { if (await run(() => api.editFeedPost(post.uuid, draft))) setEditing(false) }
  const hasMenu = post.can_delete || post.can_edit || post.can_pin
  async function submitComment() { if (!comment.trim()) return; await run(() => api.commentPost(post.uuid, comment)); setComment('') }
  async function submitShare() { await run(() => api.sharePost(post.uuid, { content: shareText, company_scope: shareAudience.company, employee_uuids: shareAudience.employees, team_uuids: shareAudience.teams })); setSharing(false); setShareText('') }

  const audienceText = post.company_scope ? 'Toàn công ty' : [...post.audience_team_names.map((name) => `Team ${name}`), ...post.audience_employee_names].join(', ')
  const reactionSummary = reactions.filter((item) => counts[item.value] > 0).map((item) => `${item.emoji} ${counts[item.value]}`).join('  ')

  return <article className={`fd-card fd-post ${post.is_official ? 'fd-post--official' : ''} ${post.pinned ? 'fd-post--pinned' : ''}`} aria-label={`Bài của ${post.author_name}`}>
    {(post.pinned || post.is_official) && <p className="fd-post__ctx">
      {post.pinned && <span className="fd-ctx fd-ctx--pin"><AppIcon name="pin"/>Bài được ghim</span>}
      {post.is_official && <span className="fd-ctx fd-ctx--official"><AppIcon name="bell"/>Thông báo chính thức</span>}
    </p>}
    <div className="fd-post__grid">
      <Avatar name={post.author_name} seed={post.author_code}/>
      <div className="fd-post__main">
        <header className="fd-post__head">
          <div className="fd-post__who">
            <p className="fd-post__line"><b>{post.author_name}</b><span aria-hidden="true">·</span><time dateTime={post.created_at} title={new Date(post.created_at).toLocaleString('vi-VN')}>{ago(post.created_at)}</time>{post.edited_at && <span className="fd-post__edited" title={new Date(post.edited_at).toLocaleString('vi-VN')}>· Đã chỉnh sửa</span>}</p>
            <small className="fd-post__aud"><AppIcon name={post.company_scope ? 'building' : 'people'}/><span>{audienceText}</span></small>
          </div>
          {hasMenu && <div className="fd-menu" ref={menuRef}>
            <button className="fd-icon" aria-label="Tùy chọn bài viết" aria-expanded={menu} onClick={() => setMenu((value) => !value)}><AppIcon name="more"/></button>
            {menu && <div className="fd-menu__list" role="menu">
              {post.can_pin && <button role="menuitem" disabled={busy} onClick={() => { setMenu(false); void run(() => api.pinFeedPost(post.uuid, !post.pinned)) }}><AppIcon name="pin"/>{post.pinned ? 'Bỏ ghim' : 'Ghim bài viết'}</button>}
              {post.can_edit && <button role="menuitem" disabled={busy} onClick={() => { setMenu(false); setDraft(post.content); setEditing(true) }}><AppIcon name="edit"/>Chỉnh sửa bài viết</button>}
              {post.can_delete && <button role="menuitem" className="danger" disabled={busy} onClick={() => { setMenu(false); setConfirming(true) }}><AppIcon name="trash"/>Xóa bài viết</button>}
            </div>}
          </div>}
        </header>
        {editing ? <div className="fd-edit">
          <textarea aria-label="Sửa nội dung bài viết" autoFocus value={draft} onChange={(event) => setDraft(event.target.value)} rows={Math.min(10, Math.max(3, draft.split('\n').length + 1))}/>
          <small>Chỉ sửa được chữ. Người nhận, ảnh/tệp và loại thông báo giữ nguyên.</small>
          <div className="fd-edit__acts"><button className="secondary-button" disabled={busy} onClick={() => { setEditing(false); setCardError('') }}>Hủy</button><button className="primary-button" disabled={busy || draft.trim() === post.content} onClick={() => void saveEdit()}>{busy ? 'Đang lưu…' : 'Lưu'}</button></div>
        </div> : post.content && <p className="fd-post__body">{post.content}</p>}
        {cardError && <p className="fd-card-error" role="alert">{cardError}</p>}
        {post.shared_post && <div className={`fd-shared ${post.shared_post.available ? '' : 'fd-shared--gone'}`}><b>{post.shared_post.available ? post.shared_post.author_name : 'Nội dung gốc không còn khả dụng'}</b>{post.shared_post.content && <p>{post.shared_post.content}</p>}</div>}
        {post.attachments.length > 0 && <div className="fd-files">{post.attachments.map((file) => <a key={file.uuid} className="fd-file" href={file.download_url}><span className="fd-file__kind">{fileKind(file.original_name)}</span><span><b>{file.original_name}</b><small>{bytes(file.size)}</small></span></a>)}</div>}
        <div className="fd-acts">
          <ReactionButton mine={post.reaction_summary.mine} count={totalReactions} summary={reactionSummary} disabled={busy} onPick={(kind) => run(() => api.reactPost(post.uuid, kind))}/>
          <button className="fd-act fd-act--comment" aria-label="Bình luận" onClick={() => { setShowComments(true); if (commentCount > 0) setAllComments(true); window.setTimeout(() => commentInput.current?.focus(), 0) }}><span className="fd-act__ico"><AppIcon name="comment"/></span>{commentCount > 0 && <span className="fd-act__n">{commentCount}</span>}</button>
          <button className="fd-act fd-act--share" aria-label="Chia sẻ" aria-expanded={sharing} onClick={() => setSharing((value) => !value)}><span className="fd-act__ico"><AppIcon name="share"/></span></button>
          {totalReactions > 0 && <span className="fd-acts__emos" aria-hidden="true">{top.map((item) => <i key={item.value}>{item.emoji}</i>)}</span>}
        </div>
      </div>
    </div>
    {sharing && <div className="fd-share">
      <div className="fd-share__head"><b>Chia sẻ trong phạm vi bài gốc</b><button className="fd-link" onClick={() => setSharing(false)}>Đóng</button></div>
      <textarea aria-label="Lời dẫn khi chia sẻ" value={shareText} onChange={(event) => setShareText(event.target.value)} placeholder="Thêm lời dẫn (không bắt buộc)"/>
      <AudiencePicker options={options} meUuid={meUuid} value={shareAudience} allowed={allowed} onChange={setShareAudience}/>
      <div className="fd-share__foot"><button className="primary-button fd-btn" disabled={busy || (!shareAudience.company && !shareAudience.employees.length && !shareAudience.teams.length)} onClick={submitShare}>Chia sẻ</button></div>
    </div>}
    {open && <div className="fd-comments">
      {!allComments && post.comments.length > 2 && <button className="fd-more" onClick={() => setAllComments(true)}>Xem {post.comments.length - 2} bình luận trước</button>}
      {visibleComments.map((item) => <CommentItem key={item.uuid} post={post} comment={item} onRefresh={onRefresh}/>)}
      <div className="fd-cin"><Avatar small name={me}/><input ref={commentInput} aria-label="Viết bình luận" value={comment} onChange={(event) => setComment(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') void submitComment() }} placeholder="Viết bình luận…"/><button disabled={busy || !comment.trim()} onClick={submitComment}>Gửi</button></div>
    </div>}
    {confirming && <ConfirmDialog title="Xóa bài viết?" message="Bài viết, bình luận và tệp đính kèm sẽ bị ẩn khỏi Bảng tin của mọi người." confirmLabel="Xóa bài viết" busy={busy} onCancel={() => setConfirming(false)} onConfirm={() => void run(() => api.deleteFeedPost(post.uuid)).finally(() => setConfirming(false))}/>}
  </article>
}

function SideColumn({ highlights, ranking, sales, onGreet }: { highlights: FeedHighlights | null; ranking: LeaderboardRow[] | null; sales: TopSeller[] | 'loading' | null; onGreet: (text: string) => void }) {
  const month = new Date().getMonth() + 1
  const ddmm = (day: number, monthValue: number) => `${String(day).padStart(2, '0')}/${String(monthValue).padStart(2, '0')}`
  const today = highlights?.birthdays.filter((person) => person.is_today) ?? []
  const later = highlights?.birthdays.filter((person) => !person.is_today) ?? []
  return <aside className="fd-rail" aria-label="Tin nhanh"><ChristmasFrame />
    <section className="fd-wg" aria-label="Sinh nhật">
      <h2><span className="fd-wg__ico fd-wg__ico--cake"><AppIcon name="cake"/></span>Sinh nhật<em>Tháng {month}</em></h2>
      {!highlights ? <p className="fd-wg__empty">Đang tải…</p> : highlights.birthdays.length === 0 ? <p className="fd-wg__empty">Tháng này chưa có sinh nhật.</p> : <>
        {today.map((person) => <div className="fd-bday" key={person.employee_uuid}>
          <Avatar name={person.display_name} seed={person.employee_uuid}/>
          <div><span className="fd-bday__tag">Hôm nay · {ddmm(person.day, person.month)}</span><b>{person.display_name}</b>{person.team_name && <small>Team {person.team_name}</small>}</div>
          <button className="fd-pillbtn" onClick={() => onGreet(`Chúc mừng sinh nhật ${person.display_name}! 🎂`)}>Chúc mừng</button>
        </div>)}
        {later.map((person) => <div className="fd-wg__row" key={person.employee_uuid}><Avatar small name={person.display_name} seed={person.employee_uuid}/><div><b>{person.display_name}</b>{person.team_name && <small>Team {person.team_name}</small>}</div><span className="fd-date">{ddmm(person.day, person.month)}</span></div>)}
      </>}
    </section>
    <section className="fd-wg" aria-label="Chào mừng người mới">
      <h2><span className="fd-wg__ico fd-wg__ico--new"><AppIcon name="sparkle"/></span>Người mới<em>Mới nhất</em></h2>
      {!highlights ? <p className="fd-wg__empty">Đang tải…</p> : highlights.newcomers.length === 0 ? <p className="fd-wg__empty">Chưa có người mới.</p>
        : highlights.newcomers.map((person) => <div className="fd-wg__row" key={person.employee_uuid}><Avatar small name={person.display_name} seed={person.employee_uuid}/><div><b>{person.display_name}</b><small>{[person.job_title, person.team_name && `Team ${person.team_name}`, `vào ${person.joined_on.slice(8, 10)}/${person.joined_on.slice(5, 7)}`].filter(Boolean).join(' · ')}</small></div><button className="fd-pillbtn fd-pillbtn--ghost" onClick={() => onGreet(`Chào mừng ${person.display_name}${person.team_name ? ` đến với Team ${person.team_name}` : ''}! 👋`)}>Chào</button></div>)}
    </section>
    {ranking && <section className="fd-wg" aria-label="Ghi nhận nhiều nhất">
      <h2><span className="fd-wg__ico fd-wg__ico--star"><AppIcon name="star"/></span>Ghi nhận nhiều nhất<em>Tháng {month}</em></h2>
      {ranking.length === 0 ? <p className="fd-wg__empty">Tháng này chưa có ai được ghi nhận.</p>
        : ranking.slice(0, 5).map((row) => <div className="fd-wg__row" key={row.employee_uuid}><span className={`fd-rank fd-rank--${Math.min(row.rank, 4)}`}>{row.rank}</span><Avatar small name={row.display_name || row.employee_code} seed={row.employee_uuid}/><div><b>{row.display_name || row.employee_code}</b><small>{row.team_name ? `Team ${row.team_name}` : 'Chưa vào Team'}</small></div><span className="fd-stars" aria-label={`${row.stars} sao`}><AppIcon name="star"/>{row.stars}</span></div>)}
    </section>}
    {sales && <section className="fd-wg" aria-label="Top doanh số">
      <h2><span className="fd-wg__ico"><AppIcon name="trend"/></span>Top doanh số<em>Tháng {month}</em></h2>
      {sales === 'loading' ? <p className="fd-wg__empty">Đang tải…</p> : sales.length === 0 ? <p className="fd-wg__empty">Tháng này chưa có doanh số Ads.</p>
        : sales.map((row) => <div className="fd-wg__row" key={row.employee_uuid}><span className={`fd-rank fd-rank--${Math.min(row.rank, 4)}`}>{row.rank}</span><Avatar small name={row.display_name || row.employee_code} seed={row.employee_uuid}/><div><b>{row.display_name || row.employee_code}</b><small>{row.team_name ? `Team ${row.team_name}` : 'Chưa vào Team'}</small></div></div>)}
    </section>}
  </aside>
}

export function FeedWorkspace({ session }: { session: Session }) {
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
  const [loading, setLoading] = useState(true)
  const [publishing, setPublishing] = useState(false)
  const [error, setError] = useState('')
  const fileInput = useRef<HTMLInputElement>(null)
  const pickerRef = useRef<HTMLDivElement>(null)
  const textArea = useRef<HTMLTextAreaElement>(null)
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
    window.setTimeout(() => { textArea.current?.focus(); textArea.current?.scrollIntoView({ block: 'center', behavior: 'smooth' }) }, 0)
  }
  function resetComposer() {
    setContent(''); setFiles([]); setOfficial(false); setWriting(false); setPicking(false)
    setAudience({ company: true, employees: [], teams: [] })
    if (fileInput.current) fileInput.current.value = ''
  }
  async function publish() {
    setPublishing(true); setError('')
    try {
      await api.createFeedPost({ content, company_scope: audience.company, employee_uuids: audience.employees, team_uuids: audience.teams, is_official: official, attachments: files })
      resetComposer()
      await refresh()
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Không đăng được bài viết.') }
    finally { setPublishing(false) }
  }

  const tooBig = files.some((file) => file.size > 10 * 1024 * 1024)
  const valid = (content.trim() || files.length) && (audience.company || audience.employees.length || audience.teams.length) && files.length <= 5 && !tooBig
  const filters: Array<[Filter, string]> = [['', 'Tất cả'], ['official', 'Thông báo chính thức'], ['team', 'Team của tôi']]

  return <section className="fd">
    <header className="fd-head">
      <div><h1>Bảng tin</h1><p>Tin của công ty và các Team bạn thuộc về</p></div>
      <div className="fd-seg" role="tablist" aria-label="Lọc bài viết">{filters.map(([key, label]) => <button key={key || 'all'} role="tab" aria-selected={filter === key} onClick={() => { if (filter !== key) { setLoading(true); setFilter(key) } }}>{label}</button>)}</div>
    </header>
    <div className="fd-grid">
      <div className="fd-col">
        {canPost && <section className={`fd-card fd-compose ${writing ? 'fd-compose--open' : ''}`} aria-label="Đăng bài">
          <div className="fd-compose__row">
            <Avatar name={me}/>
            {writing ? <textarea ref={textArea} aria-label="Nội dung bài viết" value={content} onChange={(event) => setContent(event.target.value)} placeholder="Thông báo, cập nhật công việc hoặc điều cần cả Team biết…"/>
              : <button className="fd-compose__prompt" onClick={() => startWriting()}>Bạn muốn chia sẻ gì với mọi người?</button>}
          </div>
          {files.length > 0 && <div className="fd-picked">{files.map((file) => <span key={`${file.name}-${file.lastModified}`} className={file.size > 10 * 1024 * 1024 ? 'bad' : ''}><AppIcon name="paperclip"/>{file.name}<small>{bytes(file.size)}</small><button aria-label={`Bỏ ${file.name}`} onClick={() => setFiles((current) => current.filter((item) => item !== file))}><AppIcon name="close"/></button></span>)}</div>}
          {tooBig && <p className="fd-note">Mỗi tệp tối đa 10 MB.</p>}
          <div className="fd-compose__tools">
            <label className="fd-chip"><AppIcon name="paperclip"/>Ảnh / tệp<input ref={fileInput} type="file" multiple accept=".jpg,.jpeg,.png,.webp,.gif,.pdf,.txt,.csv,.docx,.xlsx,.pptx,.zip" onChange={(event) => { setFiles(Array.from(event.target.files ?? []).slice(0, 5)); setWriting(true) }}/></label>
            <div className="fd-aud-pop" ref={pickerRef}>
              <button className="fd-chip" aria-haspopup="listbox" aria-expanded={picking} onClick={() => { setPicking((value) => !value); setWriting(true) }}><AppIcon name={audience.company ? 'building' : 'people'}/>{audienceLabel(audience, options)}<AppIcon name="selector"/></button>
              {picking && <div className="fd-aud-pop__panel"><AudiencePicker options={options} meUuid={session.employee_uuid} value={audience} onChange={(value) => { setAudience(value); if (!value.company) setOfficial(false) }}/></div>}
            </div>
            {canOfficial && audience.company && <label className="fd-check"><input type="checkbox" checked={official} onChange={(event) => setOfficial(event.target.checked)}/>Thông báo chính thức</label>}
            <span className="fd-compose__end">
              {writing && <button className="fd-link" onClick={resetComposer}>Hủy</button>}
              <button className="primary-button fd-btn" disabled={!valid || publishing} onClick={publish}>{publishing ? 'Đang đăng…' : 'Đăng bài'}</button>
            </span>
          </div>
        </section>}
        {error && <div className="fd-alert" role="alert">{error}</div>}
        {loading ? <div className="fd-card fd-empty">Đang tải Bảng tin…</div>
          : posts.length === 0 ? <div className="fd-card fd-empty"><b>{filter === 'official' ? 'Chưa có thông báo chính thức' : filter === 'team' ? 'Team của bạn chưa có bài' : 'Bảng tin đang trống'}</b><span>{filter ? 'Chọn "Tất cả" để xem mọi bài.' : 'Hãy đăng cập nhật đầu tiên cho Team hoặc công ty.'}</span></div>
          : <div className="fd-list">
            {posts.map((post) => <PostCard key={post.uuid} post={post} options={options} me={me} meUuid={session.employee_uuid} onRefresh={refresh}/>)}
            {next && <button className="secondary-button fd-loadmore" onClick={() => void loadPosts(filter, next).catch(() => setError('Không tải thêm được bài.'))}>Xem thêm bài</button>}
          </div>}
      </div>
      <SideColumn highlights={highlights} ranking={ranking} sales={sales} onGreet={startWriting}/>
    </div>
  </section>
}
