import { type CSSProperties, useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../api'
import { AppIcon } from '../components/AppIcon'
import type { FeedAttachment, FeedAudienceOptions, FeedPost, Session, Wall } from '../types'
import { LocalThumb, isPhoto } from './PostImages'
import { type OpenWall, PostCard, PostSkeleton } from './FeedWorkspace'
import { cx } from '../ui/tw'
import { Avatar, Button, EmptyState, Notice, Skeleton, avatarTone, surface } from '../ui/kit'
import { GiftEffect } from '../rewards/GiftEffect'
import { GiftPic, giftOf, starGifts } from '../rewards/star-gifts'
import './birthday.css'
import './wall.css'

// ADR-0195: a person's wall ("Trang cá nhân"), laid out as a profile timeline: cover, identity, counts, tabs, then
// one flat column of posts. Anyone working opens it from a name, writes on it and starts a private conversation
// from it. What is written on a wall stays on that wall, not on Bảng tin; the owner's own Bảng tin posts are listed
// too, each still under its own audience rule.
type Show = '' | 'notes' | 'stars' | 'photos'
const initials = (name: string) => (name || 'MR').split(' ').filter(Boolean).map((part) => part[0]).join('').slice(-2).toUpperCase()
const day = (iso: string) => { const d = new Date(iso); return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}` }
const reactionsOf = (post: FeedPost) => Object.values(post.reaction_summary.counts).reduce((sum, value) => sum + value, 0)
const round = 'grid size-9 shrink-0 cursor-pointer place-items-center rounded-full! text-ink-2 transition-colors hover:bg-surface-2 hover:text-ink'

export function WallWorkspace({ session, who, greet = '', start = '', onOpenWall, onBack, onMessage, onEditProfile, onGiveStars }: { session: Session; who: string; greet?: string; start?: Show; onOpenWall: OpenWall; onBack: () => void; onMessage: (code: string) => void; onEditProfile: () => void; onGiveStars?: () => void }) {
  const [wall, setWall] = useState<Wall | null>(null)
  const [posts, setPosts] = useState<FeedPost[]>([])
  const [next, setNext] = useState<number | null>(null)
  const [show, setShow] = useState<Show>(start)
  const [flash, setFlash] = useState('')
  const [replay, setReplay] = useState<{ amount: number; message: string } | null>(null)
  const [options, setOptions] = useState<FeedAudienceOptions>({ employees: [], teams: [] })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [content, setContent] = useState(greet)
  const [files, setFiles] = useState<File[]>([])
  const [publishing, setPublishing] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const composerText = useRef<HTMLTextAreaElement>(null)
  const me = session.display_name ?? 'Bạn'
  const said = (reason: unknown, fallback: string) => reason instanceof Error ? reason.message : fallback

  const load = useCallback(async (page = 1) => {
    const result = await api.feedPosts(page, '', who)
    setPosts((current) => page === 1 ? result.results : [...current, ...result.results.filter((post) => !current.some((had) => had.uuid === post.uuid))])
    setNext(result.next ? page + 1 : null)
  }, [who])
  const refresh = useCallback(async () => {
    setError('')
    try { await Promise.all([load(), api.wall(who).then(setWall)]) } catch (reason) { setError(said(reason, 'Không tải được trang cá nhân.')) }
  }, [load, who])
  useEffect(() => {
    let alive = true
    Promise.all([api.wall(who), api.feedPosts(1, '', who)])
      .then(([person, page]) => { if (alive) { setWall(person); setPosts(page.results); setNext(page.next ? 2 : null) } })
      .catch((reason) => { if (alive) setError(said(reason, 'Không tải được trang cá nhân.')) })
      .finally(() => { if (alive) setLoading(false) })
    api.feedAudience().then((value) => { if (alive) setOptions(value) }).catch(() => undefined)
    return () => { alive = false }
  }, [who])
  // Lưu bút and Ảnh pick from the loaded posts: keep loading until there is a screenful or nothing is left.
  const picked = !wall || (show !== 'notes' && show !== 'photos') ? Infinity : show === 'notes' ? posts.filter((post) => post.wall_owner && post.author !== wall.person.uuid).length : posts.flatMap((post) => post.attachments.filter(isPhoto)).length
  useEffect(() => { if (next && picked < 12) load(next).catch(() => setError('Không tải thêm được bài.')) }, [load, next, picked])
  const focusComposer = () => window.setTimeout(() => { const box = composerText.current; if (box) { box.focus(); box.setSelectionRange(box.value.length, box.value.length) } }, 0)
  useEffect(() => { if (greet && wall?.can_write) focusComposer() }, [greet, wall?.can_write])
  useEffect(() => {
    if (!flash) return
    document.getElementById(`wl-${flash}`)?.scrollIntoView({ block: 'center', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
    const timer = window.setTimeout(() => setFlash(''), 1700)
    return () => window.clearTimeout(timer)
  }, [flash])

  function reset() { setContent(''); setFiles([]); if (fileInput.current) fileInput.current.value = '' }
  async function publish() {
    if (!wall) return
    setPublishing(true); setError('')
    try {
      await api.createFeedPost({ content, company_scope: true, employee_uuids: [], team_uuids: [], is_official: false, attachments: files, wall_owner_uuid: wall.person.uuid })
      reset(); await refresh()
    } catch (reason) { setError(said(reason, 'Không đăng được.')) } finally { setPublishing(false) }
  }

  if (!wall) return <section className="tw wl mx-auto grid w-full max-w-[640px] content-start gap-4 pb-12">
    {error ? <><Notice>{error}</Notice><Button className="justify-self-start" icon="chevronLeft" onClick={onBack}>Quay lại</Button></>
      : <div className={cx(surface, 'overflow-hidden')} role="status"><span className="sr-only">Đang tải trang cá nhân…</span><Skeleton className="h-40 w-full rounded-none!"/><div className="grid gap-3 px-5 pb-6"><Skeleton className="-mt-12 size-24 rounded-full"/><Skeleton className="h-5 w-56"/><Skeleton className="h-3.5 w-40"/></div></div>}
  </section>

  const p = wall.person, first = p.display_name.split(' ').at(-1) || p.display_name
  const [, strong] = avatarTone(p.employee_code)
  const now = new Date(), birthday = !!p.birthday && p.birthday.day === now.getDate() && p.birthday.month === now.getMonth() + 1
  const tooBig = files.some((file) => file.size > 10 * 1024 * 1024)
  const valid = (content.trim() || files.length) && files.length <= 5 && !tooBig
  const notes = posts.filter((post) => post.wall_owner && post.author !== p.uuid)
  const gifts = wall.star_gifts ?? [], year = now.getFullYear(), granted = (p.stars ?? 0) - gifts.reduce((sum, g) => sum + g.amount, 0)
  const months = Array.from({ length: 12 }, (_, m) => gifts.filter((g) => new Date(g.created_at).getMonth() === m).reduce((sum, g) => sum + g.amount, 0)), peak = Math.max(1, ...months)
  const photos = posts.flatMap((post) => post.attachments.filter(isPhoto).map((file): { post: FeedPost; file: FeedAttachment } => ({ post, file })))
  const tabs = [['', 'Dòng thời gian', 'feed', null], ['notes', 'Lưu bút', 'note', wall.counts.notes], ...(p.stars === null ? [] : [['stars', 'Sao', 'star', p.stars] as const]), ['photos', 'Ảnh', 'zoom', next ? null : photos.length]] as const
  const stat = (count: number, label: string, to: Show) => <button type="button" onClick={() => setShow(to)} className="group cursor-pointer rounded-sm! text-left text-sm text-ink-3"><b className="font-bold text-ink tabular-nums">{count.toLocaleString('vi-VN')}</b> <span className="group-hover:underline">{label}</span></button>
  const write = (text = '') => { setShow(''); if (text && !content) setContent(text); focusComposer() }
  const blank = (icon: 'note' | 'star' | 'zoom', title: string, text: string, action?: { label: string; run: () => void }) => <div className="grid justify-items-center gap-1.5 px-6 py-12 text-center" role="tabpanel">
    <span className="wl-blank grid size-14 place-items-center rounded-full"><AppIcon name={icon} size={24}/></span>
    <b className="mt-2 text-[17px] font-bold text-ink">{title}</b><p className="max-w-[340px] text-[14px] leading-snug text-ink-3">{text}</p>
    {action && <Button variant="primary" className="mt-3 rounded-full! px-5 font-semibold" onClick={action.run}>{action.label}</Button>}
  </div>
  const openPost = (uuid: string) => { setShow(''); window.setTimeout(() => setFlash(uuid), 0) }

  return <section className="tw wl mx-auto grid w-full max-w-[980px] grid-cols-[minmax(0,1fr)_300px] items-start gap-5 pb-12 max-[1100px]:max-w-[640px] max-[1100px]:grid-cols-1">
    <div className={cx('wl-col min-w-0', surface)} style={{ '--wl-fg': strong } as CSSProperties}>
      <div className="wl-bar sticky z-10 flex h-[52px] items-center gap-3 border-b border-line bg-[color-mix(in_srgb,var(--color-surface)_86%,transparent)] px-2 backdrop-blur-md">
        <button type="button" aria-label="Quay lại" className={round} onClick={onBack}><AppIcon name="chevronLeft" size={18}/></button>
        <span className="grid min-w-0 leading-tight"><b className="truncate text-[16px] font-bold text-ink">{p.display_name}</b><small className="text-xs text-ink-3 tabular-nums">{wall.counts.wall + wall.counts.own} bài viết</small></span>
      </div>

      <header aria-label={`Trang của ${p.display_name}`}>
        <div className="wl-cover relative h-[168px] overflow-hidden max-[520px]:h-[112px]" aria-hidden="true">
          <svg className="absolute inset-0 size-full" viewBox="0 0 640 168" preserveAspectRatio="xMaxYMid slice" fill="none" stroke="currentColor">
            {[70, 120, 170, 220, 270, 320, 370].map((r, i) => <circle key={r} cx="560" cy="178" r={r} strokeWidth="1.25" opacity={0.34 - i * 0.04}/>)}
            <circle cx="560" cy="178" r="34" fill="currentColor" stroke="none" opacity=".16"/>
          </svg>
        </div>
        <div className="px-5 pb-4 max-[520px]:px-4">
          <div className="flex items-start justify-between gap-3">
            <span className={cx('relative z-[1] -mt-[58px] grid shrink-0 rounded-full p-1 max-[520px]:-mt-10', birthday ? 'wl-ring' : 'bg-surface')}><span className="grid rounded-full bg-surface p-[3px]"><span className="max-[520px]:hidden"><Avatar name={initials(p.display_name)} seed={p.employee_code} size={112}/></span><span className="hidden max-[520px]:block"><Avatar name={initials(p.display_name)} seed={p.employee_code} size={76}/></span></span></span>
            <div className="flex items-center gap-2 pt-3">
              {wall.is_me ? <Button className="rounded-full! px-4 font-semibold" onClick={onEditProfile}>Sửa hồ sơ</Button>
                : <Button variant="primary" icon="send" className="rounded-full! px-4 font-semibold" disabled={!wall.can_message} title={wall.can_message ? undefined : 'Người này không còn làm việc.'} onClick={() => onMessage(p.employee_code)}>Nhắn tin</Button>}
            </div>
          </div>
          <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1">
            <h1 className="text-[22px] leading-tight font-bold tracking-[-0.02em] text-ink">{p.display_name}</h1>
            {!p.working && <span className="rounded-full bg-surface-2 px-2 py-0.5 text-xs font-semibold text-ink-3 ring-1 ring-line ring-inset">Đã nghỉ việc</span>}
          </div>
          <p className="text-[15px] text-ink-3">@{p.employee_code}</p>
          <p className="mt-2.5 text-[15px] text-ink">{[p.job_title, p.team_name && `Team ${p.team_name}`].filter(Boolean).join(' · ') || 'Chưa có vị trí'}</p>
          <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1">
            {stat(wall.counts.own + wall.counts.wall, 'bài viết', '')}
            {stat(wall.counts.notes, 'lưu bút', 'notes')}
            {p.stars !== null && stat(p.stars, 'sao năm nay', 'stars')}
          </div>
        </div>
        <div role="tablist" aria-label="Lọc bài trên trang" className="flex border-b border-line">
          {tabs.map(([value, label, icon, count]) => <button key={value} type="button" role="tab" aria-selected={show === value} onClick={() => setShow(value)} className={cx('relative flex h-[52px] min-w-0 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-none! px-2 text-[14.5px] max-[520px]:flex-auto max-[520px]:px-1 transition-colors hover:bg-surface-2 max-[420px]:text-[13.5px]', show === value ? 'font-bold text-ink' : 'font-medium text-ink-3')}>
            <span className="grid max-[520px]:hidden"><AppIcon name={icon} size={16}/></span><span className="truncate">{label}</span>{!!count && <span className="text-[12.5px] font-medium text-ink-3 tabular-nums max-[520px]:hidden">{count.toLocaleString('vi-VN')}</span>}{show === value && <span className="absolute bottom-0 left-1/2 h-[3px] w-14 -translate-x-1/2 rounded-full bg-primary" aria-hidden="true"/>}
          </button>)}
        </div>
      </header>

      {birthday && show === '' && <div className="flex items-center gap-3 border-b border-line px-5 py-3 max-[520px]:px-4" data-testid="wall-birthday">
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-pink-transparent text-pink"><AppIcon name="cake" size={19}/></span>
        <p className="min-w-0 flex-1 text-[14.5px] leading-snug text-ink"><b className="font-semibold">{wall.is_me ? 'Hôm nay là sinh nhật bạn' : `Hôm nay là sinh nhật ${first}`}</b><span className="block text-[13px] text-ink-3">{wall.counts.wishes > 0 ? `${wall.counts.wishes} lời chúc trên trang` : wall.is_me ? 'Chúc bạn một ngày thật vui.' : 'Hãy là người chúc đầu tiên.'}</span></p>
        {wall.can_write && !wall.is_me && <Button size="sm" className="shrink-0 rounded-full! px-3.5 font-semibold" onClick={() => { if (!content) setContent(`Chúc mừng sinh nhật ${p.display_name}! 🎂`); focusComposer() }}>Viết lời chúc</Button>}
      </div>}

      {wall.can_write && show === '' && <section className="flex gap-3 border-b border-line px-5 pt-4 pb-3 max-[520px]:px-4" aria-label={wall.is_me ? 'Viết lên trang của tôi' : `Viết lên trang của ${p.display_name}`}>
        <Avatar name={initials(me)} seed={session.employee_code ?? session.employee_uuid} size={40}/>
        <div className="grid min-w-0 flex-1 gap-2">
          <textarea ref={composerText} rows={1} aria-label="Nội dung" value={content} onChange={(event) => setContent(event.target.value)} placeholder={wall.is_me ? 'Bạn đang nghĩ gì?' : `Viết gì đó cho ${first}…`} className="wl-text min-h-10 w-full resize-none border-0! bg-transparent! px-0 pt-2 text-[17px] leading-snug text-ink shadow-none! outline-none!"/>
          {files.length > 0 && <div className="flex flex-wrap gap-1.5">{files.map((file) => <span key={`${file.name}-${file.lastModified}`} className={cx('inline-flex h-[30px] max-w-full items-center gap-1.5 rounded-lg pr-2.5 pl-1 text-[12.5px] font-medium', file.size > 10 * 1024 * 1024 ? 'bg-danger-transparent text-danger' : 'bg-surface-2 text-ink ring-1 ring-line ring-inset')}>{isPhoto(file) && <LocalThumb file={file}/>}<span className="truncate">{file.name}</span></span>)}</div>}
          {tooBig && <p className="text-[12.5px] text-danger">Mỗi tệp tối đa 10 MB.</p>}
          <div className="flex items-center gap-1 border-t border-line pt-2.5">
            <label title="Thêm ảnh hoặc tệp" className={cx(round, '-ml-2 text-primary! hover:bg-primary-transparent!')}><AppIcon name="paperclip" size={18}/><span className="sr-only">Thêm ảnh hoặc tệp</span><input ref={fileInput} type="file" multiple className="pointer-events-none absolute size-px opacity-0" accept=".jpg,.jpeg,.png,.webp,.gif,.pdf,.txt,.csv,.docx,.xlsx,.pptx,.zip" onChange={(event) => setFiles(Array.from(event.target.files ?? []).slice(0, 5))}/></label>
            <span className="min-w-0 truncate text-[13px] text-ink-3">Chỉ hiện trên trang này</span>
            <span className="ml-auto flex shrink-0 items-center gap-1.5">
              {(content || files.length > 0) && <Button variant="ghost" size="sm" className="rounded-full!" onClick={reset}>Hủy</Button>}
              <Button variant="primary" size="sm" className="rounded-full! px-4 font-semibold" disabled={!valid || publishing} onClick={publish}>{publishing ? 'Đang đăng…' : 'Đăng'}</Button>
            </span>
          </div>
        </div>
      </section>}

      {error && <div className="border-b border-line p-4"><Notice>{error}</Notice></div>}
      {loading || (next && picked === 0) ? <div className="grid gap-3.5 p-4" role="status"><span className="sr-only">Đang tải…</span><PostSkeleton/><PostSkeleton/></div>
        : show === 'photos' ? (photos.length === 0 ? blank('zoom', 'Chưa có ảnh nào', wall.is_me ? 'Ảnh bạn đăng và ảnh mọi người gửi lên trang sẽ nằm ở đây.' : `Ảnh ${first} đăng và ảnh mọi người gửi lên trang sẽ nằm ở đây.`, wall.can_write ? { label: 'Đăng ảnh', run: () => { setShow(''); window.setTimeout(() => fileInput.current?.click(), 0) } } : undefined)
          : <div className="grid grid-cols-3 gap-0.5" role="tabpanel">{photos.map(({ post, file }) => <button key={file.uuid} type="button" className="wl-tile relative aspect-square cursor-pointer overflow-hidden rounded-none! bg-surface-2 p-0" aria-label={`Mở bài có ảnh ${file.original_name}`} onClick={() => openPost(post.uuid)}>
            <img src={file.download_url} alt="" loading="lazy" decoding="async" className="size-full object-cover"/>
            <span className="absolute inset-0 flex items-center justify-center gap-4 bg-black/45 text-[14px] font-semibold text-white tabular-nums"><span className="inline-flex items-center gap-1.5"><AppIcon name="thumb" size={17}/>{reactionsOf(post)}</span><span className="inline-flex items-center gap-1.5"><AppIcon name="comment" size={17}/>{post.comments.length}</span></span>
          </button>)}</div>)
        : show === 'notes' ? (notes.length === 0 ? blank('note', wall.is_me ? 'Sổ lưu bút còn trống' : `Chưa ai viết lưu bút cho ${first}`, wall.is_me ? 'Lời nhắn đồng nghiệp viết lên trang của bạn sẽ được dán ở đây.' : 'Một lời cảm ơn, một lời chúc hay một kỷ niệm chung. Viết xong là dán lên đây.', wall.can_write && !wall.is_me ? { label: 'Viết lưu bút', run: () => write() } : undefined)
          : <div className="wl-notes p-4 max-[520px]:p-3" role="tabpanel">
            {wall.can_write && !wall.is_me && <button type="button" className="wl-note wl-note-add grid w-full cursor-pointer place-items-center gap-1 text-[14px] font-semibold text-ink-3" onClick={() => write()}><AppIcon name="plus" size={20}/>Viết lưu bút cho {first}</button>}
            {notes.map((post) => { const photo = post.attachments.find(isPhoto); return <button key={post.uuid} type="button" className="wl-note grid w-full cursor-pointer gap-2.5 text-left" style={{ '--wl-note': avatarTone(post.author_code)[1] } as CSSProperties} aria-label={`Mở lưu bút của ${post.author_name}`} onClick={() => openPost(post.uuid)}>
              {photo && <img src={photo.download_url} alt="" loading="lazy" decoding="async" className="aspect-[4/3] w-full rounded-lg object-cover"/>}
              {post.content && <p className="line-clamp-[8] text-[15px] leading-relaxed whitespace-pre-line text-ink">{post.content}</p>}
              <span className="flex items-center gap-2 pt-0.5"><Avatar name={initials(post.author_name)} seed={post.author_code} size={26}/><span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-ink">{post.author_name}</span><span className="shrink-0 text-[12.5px] text-ink-3 tabular-nums">{day(post.created_at)}</span></span>
            </button> })}
          </div>)
        : show === 'stars' ? (gifts.length === 0 && !p.stars ? blank('star', wall.is_me ? 'Năm nay bạn chưa nhận sao nào' : `${first} chưa nhận sao nào năm nay`, 'Sao là lời ghi nhận đồng nghiệp tặng nhau. Mỗi sao kèm một lời nhắn.', onGiveStars && !wall.is_me && p.working ? { label: `Tặng sao cho ${first}`, run: onGiveStars } : undefined)
          : <div role="tabpanel">
            <div className="grid grid-cols-[auto_minmax(0,1fr)] items-end gap-x-6 gap-y-4 border-b border-line px-5 py-5 max-[520px]:grid-cols-1 max-[520px]:px-4">
              <div><p className="flex items-baseline gap-2"><b className="text-[40px] leading-none font-bold tracking-[-0.03em] text-ink tabular-nums">{(p.stars ?? 0).toLocaleString('vi-VN')}</b><span className="text-[14px] text-ink-3">sao trong năm {year}</span></p>
                {granted > 0 && <p className="mt-2 text-[13px] text-ink-3">Trong đó {granted.toLocaleString('vi-VN')} sao do quản lý cấp</p>}
                {onGiveStars && !wall.is_me && p.working && <Button size="sm" icon="star" className="mt-3 rounded-full! px-3.5 font-semibold" onClick={onGiveStars}>Tặng sao cho {first}</Button>}</div>
              <div className="wl-bars" role="img" aria-label={`Sao đồng nghiệp tặng theo tháng trong năm ${year}`}>{months.map((value, m) => <span key={m} className={cx(m === now.getMonth() && 'is-now')} title={`Tháng ${m + 1}: ${value} sao`}><i style={{ height: `${Math.max(value ? 8 : 0, Math.round(value / peak * 100))}%` }}/><small>{m + 1}</small></span>)}</div>
            </div>
            {gifts.length > 0 && <ul aria-label="Tủ quà" className="grid grid-cols-[repeat(auto-fit,minmax(64px,1fr))] gap-y-3 border-b border-line px-3 py-4">{[...starGifts].reverse().map((kind) => { const count = gifts.filter((g) => giftOf(g.amount) === kind).length
              return <li key={kind.id} className={cx('grid justify-items-center gap-1 text-center', !count && 'opacity-35 grayscale')}><GiftPic gift={kind} size={50}/><span className="text-xs text-ink-2">{kind.name}</span><b className="text-[15px] leading-none font-bold text-ink tabular-nums">{count}</b></li> })}</ul>}
            {replay && <GiftEffect amount={replay.amount} title={giftOf(replay.amount).name} note={replay.message} onDone={() => setReplay(null)}/>}
            <ul>{gifts.map((g) => <li key={g.uuid} className="flex gap-3 border-b border-line px-5 py-3.5 last:border-b-0 max-[520px]:px-4">
              <button type="button" className="gift-pick shrink-0 cursor-pointer self-start rounded-xl!" aria-label={`Xem lại ${giftOf(g.amount).name}`} onClick={() => setReplay(g)}><GiftPic gift={giftOf(g.amount)} size={44}/></button>
              <div className="min-w-0 flex-1"><p className="text-[14.5px] leading-snug text-ink"><b className="font-semibold">{giftOf(g.amount).name}</b> <span className="text-[13px] text-ink-3">· {g.from_name || 'Ẩn danh'}{g.reason ? ` · ${g.reason}` : ''} · {day(g.created_at)}</span></p>
                {g.message && <p className="mt-0.5 text-[15px] leading-relaxed whitespace-pre-line text-ink">{g.message}</p>}</div>
              <span className="wl-star inline-flex h-7 shrink-0 items-center gap-1 self-start rounded-full px-2.5 text-[13px] font-bold tabular-nums"><AppIcon name="star" size={14}/>+{g.amount}</span>
            </li>)}</ul>
          </div>)
        : posts.length === 0 ? <EmptyState icon="feed" title={wall.is_me ? 'Trang của bạn chưa có bài nào' : `Trang của ${first} chưa có bài nào`} description={wall.can_write && !wall.is_me ? 'Hãy là người đầu tiên viết lên trang.' : undefined}/>
        : <div className="wl-stream" role="tabpanel">
          {posts.map((post) => <div key={post.uuid} id={`wl-${post.uuid}`} className={cx(flash === post.uuid && 'wl-flash')}><PostCard post={post} options={options} me={me} meUuid={session.employee_uuid} onRefresh={refresh} onOpenWall={onOpenWall} onWall={p.uuid}/></div>)}
        </div>}
      {!loading && next && picked > 0 && show !== 'stars' && <div className="grid place-items-center border-t border-line py-3"><Button variant="ghost" className="rounded-full! px-5 text-primary!" onClick={() => void load(next).catch(() => setError('Không tải thêm được bài.'))}>Xem thêm</Button></div>}
    </div>

    <aside className={cx('wl-rail sticky grid min-w-0 max-[1100px]:hidden', surface)} aria-label={`Thêm về ${p.display_name}`}>
      <section className="px-4 pt-3.5 pb-4">
        <h2 className="flex items-center text-[15px] font-bold text-ink">Ảnh{photos.length > 6 && <button type="button" className="ml-auto cursor-pointer rounded-sm! text-[13px] font-medium text-primary hover:underline" onClick={() => setShow('photos')}>Xem tất cả</button>}</h2>
        {photos.length === 0 ? <p className="pt-1.5 text-[13px] text-ink-3">Chưa có ảnh nào.</p>
          : <div className="mt-2.5 grid grid-cols-3 gap-0.5 overflow-hidden rounded-xl">{photos.slice(0, 6).map(({ post, file }) => <button key={file.uuid} type="button" className="aspect-square cursor-pointer overflow-hidden rounded-none! bg-surface-2 p-0 transition-[filter] hover:brightness-90" aria-label={`Mở bài có ảnh ${file.original_name}`} onClick={() => openPost(post.uuid)}><img src={file.download_url} alt="" loading="lazy" decoding="async" className="size-full object-cover"/></button>)}</div>}
      </section>
      {wall.teammates.length > 0 && <section className="border-t border-line px-4 pt-3.5 pb-2.5">
        <h2 className="text-[15px] font-bold text-ink">{p.team_name ? `Cùng Team ${p.team_name}` : 'Cùng Team'}</h2>
        <ul className="mt-1.5 grid">{wall.teammates.map((mate) => <li key={mate.uuid}><button type="button" className="-mx-2 flex w-[calc(100%+16px)] cursor-pointer items-center gap-2.5 rounded-lg! px-2 py-1.5 text-left transition-colors hover:bg-surface-2" onClick={() => onOpenWall(mate.uuid)}>
          <Avatar name={initials(mate.display_name)} seed={mate.employee_code} size={36}/>
          <span className="grid min-w-0 flex-1 leading-tight"><b className="truncate text-[14px] font-semibold text-ink">{mate.display_name}</b><small className="truncate text-[12.5px] text-ink-3">{mate.job_title || `@${mate.employee_code}`}</small></span>
        </button></li>)}</ul>
      </section>}
    </aside>
  </section>
}
