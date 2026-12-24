import { type CSSProperties, useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../api'
import { AppIcon } from '../components/AppIcon'
import type { FeedAttachment, FeedAudienceOptions, FeedPost, Session, Wall } from '../types'
import { LocalThumb, isPhoto } from './PostImages'
import { type OpenWall, PostCard, PostSkeleton } from './FeedWorkspace'
import { cx } from '../ui/tw'
import { Avatar, Button, EmptyState, Notice, Skeleton, avatarTone, surface } from '../ui/kit'
import './birthday.css'
import './wall.css'

// ADR-0195: a person's wall ("Trang cá nhân"), laid out as a profile timeline: cover, identity, counts, tabs, then
// one flat column of posts. Anyone working opens it from a name, writes on it and starts a private conversation
// from it. What is written on a wall stays on that wall, not on Bảng tin; the owner's own Bảng tin posts are listed
// too, each still under its own audience rule.
type Show = '' | 'wall' | 'own' | 'photos'
const initials = (name: string) => (name || 'MR').split(' ').filter(Boolean).map((part) => part[0]).join('').slice(-2).toUpperCase()
const two = (value: number) => String(value).padStart(2, '0')
const reactionsOf = (post: FeedPost) => Object.values(post.reaction_summary.counts).reduce((sum, value) => sum + value, 0)
const round = 'grid size-9 shrink-0 cursor-pointer place-items-center rounded-full! text-ink-2 transition-colors hover:bg-surface-2 hover:text-ink'

export function WallWorkspace({ session, who, greet = '', onOpenWall, onBack, onMessage, onEditProfile }: { session: Session; who: string; greet?: string; onOpenWall: OpenWall; onBack: () => void; onMessage: (code: string) => void; onEditProfile: () => void }) {
  const [wall, setWall] = useState<Wall | null>(null)
  const [posts, setPosts] = useState<FeedPost[]>([])
  const [next, setNext] = useState<number | null>(null)
  const [show, setShow] = useState<Show>('')
  const [flash, setFlash] = useState('')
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
    setPosts((current) => page === 1 ? result.results : [...current, ...result.results])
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
  const shown = posts.filter((post) => show === '' || show === 'photos' || (show === 'wall') === !!post.wall_owner)
  const photos = posts.flatMap((post) => post.attachments.filter(isPhoto).map((file): { post: FeedPost; file: FeedAttachment } => ({ post, file })))
  const tabs = [['', 'Tất cả'], ['wall', 'Lời nhắn'], ['own', 'Bài viết'], ['photos', 'Ảnh']] as const
  const stat = (count: number, label: string, to?: Show) => { const body = <><b className="font-bold text-ink tabular-nums">{count.toLocaleString('vi-VN')}</b> <span className="group-hover:underline">{label}</span></>
    return to === undefined ? <span className="text-sm text-ink-3">{body}</span> : <button type="button" onClick={() => setShow(to)} className="group cursor-pointer rounded-sm! text-left text-sm text-ink-3">{body}</button> }
  const meta = (icon: 'calendar' | 'cake' | 'people', text: string) => <span className="inline-flex items-center gap-1.5"><AppIcon name={icon} size={16}/>{text}</span>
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
          <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-ink-3">
            {p.joined_on && meta('calendar', `Vào công ty ${p.joined_on.slice(5, 7)}/${p.joined_on.slice(0, 4)}`)}
            {p.birthday && meta('cake', `Sinh nhật ${two(p.birthday.day)}/${two(p.birthday.month)}`)}
          </p>
          <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1">
            {stat(wall.counts.own, 'bài viết', 'own')}
            {stat(wall.counts.wall, wall.is_me ? 'lời nhắn trên trang' : `lời nhắn cho ${first}`, 'wall')}
            {p.stars !== null && stat(p.stars, 'sao năm nay')}
          </div>
        </div>
        <div role="tablist" aria-label="Lọc bài trên trang" className="flex border-b border-line">
          {tabs.map(([value, label]) => <button key={value} type="button" role="tab" aria-selected={show === value} onClick={() => setShow(value)} className={cx('relative h-[52px] min-w-0 flex-1 cursor-pointer justify-center truncate rounded-none! px-2 text-center! text-[14.5px] transition-colors hover:bg-surface-2 max-[420px]:text-[13.5px]', show === value ? 'font-bold text-ink' : 'font-medium text-ink-3')}>
            {label}{show === value && <span className="absolute bottom-0 left-1/2 h-[3px] w-14 -translate-x-1/2 rounded-full bg-primary" aria-hidden="true"/>}
          </button>)}
        </div>
      </header>

      {birthday && show !== 'photos' && <div className="flex items-center gap-3 border-b border-line px-5 py-3 max-[520px]:px-4" data-testid="wall-birthday">
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-pink-transparent text-pink"><AppIcon name="cake" size={19}/></span>
        <p className="min-w-0 flex-1 text-[14.5px] leading-snug text-ink"><b className="font-semibold">{wall.is_me ? 'Hôm nay là sinh nhật bạn' : `Hôm nay là sinh nhật ${first}`}</b><span className="block text-[13px] text-ink-3">{wall.counts.wishes > 0 ? `${wall.counts.wishes} lời chúc trên trang` : wall.is_me ? 'Chúc bạn một ngày thật vui.' : 'Hãy là người chúc đầu tiên.'}</span></p>
        {wall.can_write && !wall.is_me && <Button size="sm" className="shrink-0 rounded-full! px-3.5 font-semibold" onClick={() => { if (!content) setContent(`Chúc mừng sinh nhật ${p.display_name}! 🎂`); focusComposer() }}>Viết lời chúc</Button>}
      </div>}

      {wall.can_write && show !== 'photos' && <section className="flex gap-3 border-b border-line px-5 pt-4 pb-3 max-[520px]:px-4" aria-label={wall.is_me ? 'Viết lên trang của tôi' : `Viết lên trang của ${p.display_name}`}>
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
      {loading ? <div className="grid gap-3.5 p-4" role="status"><span className="sr-only">Đang tải…</span><PostSkeleton/><PostSkeleton/></div>
        : show === 'photos' ? (photos.length === 0 ? <EmptyState icon="feed" title="Chưa có ảnh nào"/>
          : <div className="grid grid-cols-3 gap-0.5" role="tabpanel">{photos.map(({ post, file }) => <button key={file.uuid} type="button" className="wl-tile relative aspect-square cursor-pointer overflow-hidden rounded-none! bg-surface-2 p-0" aria-label={`Mở bài có ảnh ${file.original_name}`} onClick={() => openPost(post.uuid)}>
            <img src={file.download_url} alt="" loading="lazy" decoding="async" className="size-full object-cover"/>
            <span className="absolute inset-0 flex items-center justify-center gap-4 bg-black/45 text-[14px] font-semibold text-white tabular-nums"><span className="inline-flex items-center gap-1.5"><AppIcon name="thumb" size={17}/>{reactionsOf(post)}</span><span className="inline-flex items-center gap-1.5"><AppIcon name="comment" size={17}/>{post.comments.length}</span></span>
          </button>)}</div>)
        : shown.length === 0 ? <EmptyState icon="feed" title={show === 'own' ? 'Chưa có bài nào' : wall.is_me ? 'Chưa ai viết lên trang của bạn' : `Chưa ai viết cho ${first}`} description={wall.can_write && !wall.is_me && show !== 'own' ? 'Hãy là người đầu tiên.' : undefined}/>
        : <div className="wl-stream" role="tabpanel">
          {shown.map((post) => <div key={post.uuid} id={`wl-${post.uuid}`} className={cx(flash === post.uuid && 'wl-flash')}><PostCard post={post} options={options} me={me} meUuid={session.employee_uuid} onRefresh={refresh} onOpenWall={onOpenWall} onWall={p.uuid}/></div>)}
          {next && <div className="grid place-items-center border-t border-line py-3"><Button variant="ghost" className="rounded-full! px-5 text-primary!" onClick={() => void load(next).catch(() => setError('Không tải thêm được bài.'))}>Xem thêm bài</Button></div>}
        </div>}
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
