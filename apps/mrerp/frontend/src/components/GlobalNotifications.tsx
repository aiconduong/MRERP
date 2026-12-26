import { useEffect, useRef, useState } from 'react'
import { api } from '../api'
import type { DashboardNotification } from '../types'
import { AppIcon } from './AppIcon'
import { popover } from '../settings/ui'
import { cx } from '../ui/tw'
import { newcomers, play } from '../sound/sound'

type Destination = 'profile' | 'feed' | 'tasks' | 'leave' | 'recruitment' | 'documents' | 'rewards' | 'performance' | 'requests' | 'calendar' | 'taskboard' | 'notes' | 'reports' | 'feedback' | 'clock' | 'chat' | 'wall' | 'checkin'

function destinationFor(notification: DashboardNotification): Destination {
  if ((notification.target_type as string) === 'chat') return 'chat'
  if (notification.target_type === 'calendar') return 'calendar'
  if (notification.target_type === 'taskboard_task' || notification.target_type === 'taskboard_todo' || notification.target_type === 'taskboard_group') return 'taskboard'
  if (notification.target_type === 'note' || notification.target_type === 'note_folder') return 'notes'
  if ((notification.target_type as string) === 'report') return 'reports'
  if ((notification.target_type as string) === 'checkin') return 'checkin'
  if (notification.target_type === 'attendance_clock') return 'clock'
  if (notification.target_type === 'star_gift' || notification.target_type === 'reward_redemption') return 'rewards'
  if ((notification.target_type as string) === 'wall') return 'wall' // ADR-0195: target_uuid is the wall's owner
  if (notification.target_type === 'post') return 'feed'
  if (notification.target_type === 'task' || notification.target_type === 'goal') return 'taskboard'
  if ((notification.target_type as string) === 'doc' || (notification.target_type as string) === 'doc_folder') return 'documents'
  if (notification.target_type === 'leave') return 'leave'
  if (notification.target_type === 'approval') return 'requests'
  if (notification.target_type === 'recruitment') return 'recruitment'
  if (notification.target_type === 'document') return 'documents'
  if (notification.target_type === 'performance') return 'performance'
  if (notification.target_type === 'recognition') return 'performance'
  if (notification.target_type === 'feedback') return 'feedback'
  return 'profile'
}

type NotificationIcon = Parameters<typeof AppIcon>[0]['name']
function notificationIcon(kind: string): NotificationIcon {
  return kind === 'calendar' ? 'calendar' : kind === 'task' ? 'tasks' : kind === 'goal' ? 'goal' : kind === 'leave' ? 'leave' : kind === 'account' ? 'profile' : kind === 'recruitment' ? 'recruitment' : kind === 'report' ? 'progress' : kind === 'document' ? 'documents' : kind === 'recognition' ? 'rewards' : kind === 'approval' ? 'requests' : kind === 'feedback' ? 'comment' : 'feed'
}

function when(value: string) {
  return new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(value))
}

export function GlobalNotifications({ refreshKey, onGifts, onNavigate }: { refreshKey: string; onGifts?: (unread: string) => void; onNavigate: (target: Destination, uuid?: string) => void }) {
  const wrapperRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [notifications, setNotifications] = useState<DashboardNotification[]>([])
  const [unreadCount, setUnreadCount] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const giftKey = notifications.filter((item) => item.target_type === 'star_gift' && !item.is_read).map((item) => item.uuid).join()
  useEffect(() => { onGifts?.(giftKey) }, [giftKey, onGifts])

  // User 26/12/2026: something new and unread rings the bell. Chat rows are left to the message sound (App.tsx).
  const fresh = useRef(newcomers<true>())
  const ring = (rows: DashboardNotification[]) => { if (fresh.current(new Map(rows.filter((item) => !item.is_read && (item.target_type as string) !== 'chat').map((item) => [item.uuid, true as const])), (was) => !was)) play('notice') }

  async function load() {
    try {
      const data = await api.dashboard()
      setError('')
      ring(data.private.notifications)
      setNotifications(data.private.notifications)
      setUnreadCount(data.private.unread_count)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Không tải được thông báo.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    let cancelled = false
    let pending = false
    function refresh() {
      if (document.hidden || pending) return
      pending = true
      api.dashboard()
      .then((data) => {
        if (cancelled) return
        setError('')
        ring(data.private.notifications)
        setNotifications(data.private.notifications)
        setUnreadCount(data.private.unread_count)
      })
      .catch((reason) => { if (!cancelled) setError(reason instanceof Error ? reason.message : 'Không tải được thông báo.') })
      .finally(() => { pending = false; if (!cancelled) setLoading(false) })
    }
    refresh()
    const timer = window.setInterval(refresh, 30000)
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('mrerp:notifications-changed', refresh)
    return () => {
      cancelled = true
      window.clearInterval(timer)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('mrerp:notifications-changed', refresh)
    }
  }, [refreshKey])
  useEffect(() => {
    function dismiss(event: MouseEvent) {
      if (!wrapperRef.current?.contains(event.target as Node)) setOpen(false)
    }
    function escape(event: KeyboardEvent) { if (event.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', dismiss)
    document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('mousedown', dismiss); document.removeEventListener('keydown', escape) }
  }, [])

  async function openNotification(notification: DashboardNotification) {
    setOpen(false)
    // ADR-0145: Lịch, Quản lý Task, Ghi chú and Góp ý (ADR 20261225-gop-y-dong-va-xin-mo-lai) open the item named in the URL (?event= / ?task= / ?note= / ?feedback=).
    const param = notification.target_type === 'calendar' ? 'event' : notification.target_type === 'taskboard_task' || notification.target_type === 'taskboard_todo' ? 'task' : notification.target_type === 'note' ? 'note' : notification.target_type === 'feedback' ? 'feedback' : null
    if (param && notification.target_uuid) {
      const url = new URL(window.location.href)
      url.searchParams.set(param, notification.target_uuid)
      window.history.replaceState(null, '', url)
      window.dispatchEvent(new PopStateEvent('popstate'))
    }
    onNavigate(destinationFor(notification), notification.target_uuid ?? undefined)
    if (notification.is_read) return
    try {
      await api.readNotification(notification.uuid)
      setNotifications((items) => items.map((item) => item.uuid === notification.uuid ? { ...item, is_read: true } : item))
      setUnreadCount((count) => Math.max(0, count - 1))
      window.dispatchEvent(new Event('mrerp:notifications-changed'))
    } catch {
      setError('Đã mở nội dung nhưng chưa lưu được trạng thái đã đọc.')
    }
  }

  // ADR-0184: a notification tapped on the phone's lock screen, whether the ERP was open (message) or not (?notice=).
  const openTapped = useRef<(uuid: string) => void>(() => undefined)
  useEffect(() => {
    openTapped.current = (uuid) => {
      void api.dashboard().then((data) => {
        const item = data.private.notifications.find((row) => row.uuid === uuid)
        if (item) void openNotification(item)
        else setOpen(true)
      }).catch(() => setOpen(true))
    }
  })
  useEffect(() => {
    const url = new URL(window.location.href), uuid = url.searchParams.get('notice')
    if (uuid) {
      url.searchParams.delete('notice')
      window.history.replaceState(null, '', url)
      openTapped.current(uuid)
    }
    const heard = (event: MessageEvent) => { if (event.data?.type === 'mrerp:open-notification' && event.data.uuid) openTapped.current(String(event.data.uuid)) }
    navigator.serviceWorker?.addEventListener('message', heard)
    return () => navigator.serviceWorker?.removeEventListener('message', heard)
  }, [])

  async function readAll() {
    try {
      await api.readAllNotifications()
      setNotifications((items) => items.map((item) => ({ ...item, is_read: true })))
      setUnreadCount(0)
      window.dispatchEvent(new Event('mrerp:notifications-changed'))
    } catch {
      setError('Chưa thể đánh dấu tất cả đã đọc.')
    }
  }

  return <div className="global-notifications" ref={wrapperRef}>
    <button className="chrome-icon-button notification-trigger" aria-label={`Thông báo${unreadCount ? `, ${unreadCount} chưa đọc` : ''}`} aria-expanded={open} aria-controls="global-notification-panel" onClick={() => { setOpen((value) => !value); if (!open) void load() }}>
      <AppIcon name="bell" size={20} />
      {unreadCount > 0 && <span className="notification-badge" aria-hidden="true">{unreadCount > 99 ? '99+' : unreadCount}</span>}
    </button>
    {open && <section id="global-notification-panel" className={cx(popover, 'top-[calc(100%+8px)] right-0 grid w-[380px] max-sm:fixed! max-sm:inset-x-2 max-sm:top-16 max-sm:w-auto')} role="dialog" aria-label="Thông báo của tôi">
      <header className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
        <div className="grid gap-0.5"><strong className="text-sm font-semibold text-ink">Thông báo</strong><span className="text-xs text-ink-3 tabular-nums">{unreadCount ? `${unreadCount} chưa đọc` : 'Đã đọc hết'}</span></div>
        {unreadCount > 0 && <button className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md! px-2 text-xs font-medium text-primary transition-colors hover:bg-primary-transparent" onClick={readAll}><AppIcon name="check" size={14}/>Đọc tất cả</button>}
      </header>
      {error && <div className="mx-3 mt-3 rounded-lg border border-danger/20 bg-danger-transparent px-3 py-2 text-xs text-danger" role="status">{error}</div>}
      {loading
        ? <div className="grid gap-3 p-4" aria-label="Đang tải thông báo…">{[0, 1, 2].map((key) => <div key={key} className="flex gap-3"><span className="size-8 shrink-0 animate-shimmer rounded-lg bg-[linear-gradient(90deg,var(--color-surface-2)_0%,var(--color-line)_50%,var(--color-surface-2)_100%)] bg-[length:800px_100%]"/><span className="grid flex-1 gap-1.5"><span className="h-2.5 w-24 animate-shimmer rounded bg-[linear-gradient(90deg,var(--color-surface-2)_0%,var(--color-line)_50%,var(--color-surface-2)_100%)] bg-[length:800px_100%]"/><span className="h-3 w-full animate-shimmer rounded bg-[linear-gradient(90deg,var(--color-surface-2)_0%,var(--color-line)_50%,var(--color-surface-2)_100%)] bg-[length:800px_100%]"/></span></div>)}<span className="sr-only">Đang tải thông báo…</span></div>
        : notifications.length === 0
          ? <div className="grid justify-items-center gap-1.5 px-6 py-10 text-center"><span className="mb-1 grid size-11 place-items-center rounded-full bg-surface-2 text-ink-3 ring-8 ring-surface-2/50"><AppIcon name="bell" size={20}/></span><strong className="text-sm font-semibold text-ink">Chưa có thông báo mới</strong></div>
          : <div className="max-h-[min(480px,calc(100dvh-200px))] overflow-y-auto overscroll-contain p-1.5">{notifications.slice(0, 10).map((item) => <button key={item.uuid} className={cx('relative grid w-full cursor-pointer grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-3 rounded-lg! px-2.5 py-2.5 text-left transition-colors duration-150 hover:bg-surface-2 focus-visible:bg-surface-2 focus-visible:outline-none', !item.is_read && 'bg-primary-transparent/50')} onClick={() => openNotification(item)}>
            <span className={cx('grid size-8 place-items-center rounded-lg ring-1 ring-inset', item.is_read ? 'bg-surface-2 text-ink-3 ring-line' : 'bg-surface text-primary ring-primary/25')}><AppIcon name={notificationIcon(item.kind)} size={16}/></span>
            <span className="grid min-w-0 gap-0.5"><small className="text-[11px] text-ink-3 tabular-nums">{item.kind_label} · {when(item.created_at)}</small><strong className={cx('text-[13px] leading-snug', item.is_read ? 'font-medium text-ink-2' : 'font-semibold text-ink')}>{item.title}</strong>{item.body && <em className="line-clamp-2 text-xs not-italic text-ink-3">{item.body}</em>}</span>
            {!item.is_read ? <i aria-label="Chưa đọc" className="mt-1.5 size-2 rounded-full bg-primary"/> : <span/>}
          </button>)}</div>}
      <footer className="border-t border-line bg-surface-2 p-1.5"><button className="flex h-8 w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg! text-[13px] font-medium text-ink-2 transition-colors hover:bg-surface hover:text-ink" onClick={() => { setOpen(false); onNavigate('profile') }}><AppIcon name="profile" size={15}/>Mở hồ sơ của tôi</button></footer>
    </section>}
  </div>
}
