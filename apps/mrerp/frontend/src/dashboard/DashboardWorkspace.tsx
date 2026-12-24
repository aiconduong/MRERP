import { useEffect, useState } from 'react'
import { api } from '../api'
import { AppIcon } from '../components/AppIcon'
import type { DashboardData, DashboardNotification } from '../types'
import { Avatar, Badge, Button, EmptyState, Skeleton, surface } from '../ui/kit'
import { cx } from '../ui/tw'
import { ScreenHeader } from '../settings/ui'

const row = 'flex w-full cursor-pointer items-start gap-3 rounded-lg! px-3 py-2.5 text-left transition-colors duration-150 hover:bg-surface-2 focus-visible:bg-surface-2 focus-visible:outline-none'
const tile = 'grid size-8 shrink-0 place-items-center rounded-lg ring-1 ring-inset'

type Destination = 'profile' | 'feed' | 'tasks' | 'leave' | 'recruitment' | 'documents' | 'rewards' | 'requests'

function when(value: string) {
  return new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(value))
}

function targetFor(notification: DashboardNotification): Destination {
  if (notification.target_type === 'post' || (notification.target_type as string) === 'wall') return 'feed'
  if (notification.target_type === 'task' || notification.target_type === 'goal') return 'tasks'
  if (notification.target_type === 'leave') return 'leave'
  if (notification.target_type === 'approval') return 'requests'
  if (notification.target_type === 'recruitment') return 'recruitment'
  if (notification.target_type === 'document') return 'documents'
  if (notification.target_type === 'recognition') return 'rewards'
  return 'profile'
}

export function DashboardWorkspace({ onNavigate }: { onNavigate: (target: Destination) => void }) {
  const [data, setData] = useState<DashboardData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [actionError, setActionError] = useState('')

  async function load() {
    setLoading(true)
    setError('')
    try { setData(await api.dashboard()) }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Không tải được Tổng quan.') }
    finally { setLoading(false) }
  }

  useEffect(() => {
    api.dashboard().then(setData).catch((reason) => setError(reason instanceof Error ? reason.message : 'Không tải được Tổng quan.')).finally(() => setLoading(false))
    function refreshNotifications() { void load() }
    window.addEventListener('mrerp:notifications-changed', refreshNotifications)
    return () => window.removeEventListener('mrerp:notifications-changed', refreshNotifications)
  }, [])

  async function openNotification(notification: DashboardNotification) {
    onNavigate(targetFor(notification))
    if (!notification.is_read) {
      setData((current) => current ? { ...current, private: { ...current.private, unread_count: Math.max(0, current.private.unread_count - 1), notifications: current.private.notifications.map((item) => item.uuid === notification.uuid ? { ...item, is_read: true } : item) } } : current)
      try {
        await api.readNotification(notification.uuid)
      } catch {
        setActionError('Đã mở nội dung nhưng chưa thể lưu trạng thái đã đọc. Bạn có thể thử lại sau.')
      }
    }
  }

  async function readAll() {
    setActionError('')
    try {
      await api.readAllNotifications()
      setData((current) => current ? { ...current, private: { ...current.private, unread_count: 0, notifications: current.private.notifications.map((item) => ({ ...item, is_read: true })) } } : current)
    } catch {
      setActionError('Chưa thể đánh dấu tất cả đã đọc. Vui lòng thử lại.')
    }
  }

  if (loading) return <div className="tw grid gap-5" aria-label="Đang tải Tổng quan">
    <div className="grid gap-2"><Skeleton className="h-6 w-96 max-w-full"/><Skeleton className="h-4 w-80 max-w-full"/></div>
    <div className="grid gap-5 lg:grid-cols-2">{[0, 1].map((key) => <div key={key} className={cx(surface, 'grid gap-3 p-5')}><Skeleton className="h-4 w-40"/>{[0, 1, 2, 3].map((line) => <Skeleton key={line} className="h-12 w-full"/>)}</div>)}</div>
  </div>
  if (error) return <div className="tw"><div className={surface}><EmptyState icon="bell" title="Chưa tải được Tổng quan" description={error} action={<Button icon="returned" onClick={load}>Thử lại</Button>}/></div></div>
  if (!data) return null

  return <div className="tw grid gap-5 pb-12">
    <section aria-labelledby="dashboard-welcome-title" className="flex flex-wrap items-end justify-between gap-4">
      <ScreenHeader titleId="dashboard-welcome-title" title="Mọi điều cần biết để bắt đầu ngày làm việc." description="Thông tin toàn công ty ở bên trái. Việc chỉ liên quan đến bạn ở bên phải."/>
      <div className={cx(surface, 'flex items-center gap-3 px-4 py-3')} aria-label={`${data.private.unread_count} thông báo chưa đọc`}><span className="grid size-9 place-items-center rounded-lg bg-primary-transparent text-primary"><AppIcon name="bell" size={18}/></span><span className="grid leading-tight"><strong className="text-2xl font-semibold text-ink tabular-nums">{data.private.unread_count}</strong><small className="text-xs text-ink-3">chưa đọc</small></span></div>
    </section>
    <div className="grid items-start gap-5 lg:grid-cols-2">
      <section className={cx(surface, 'min-w-0')}>
        <header className="flex items-start justify-between gap-3 border-b border-line px-5 py-3.5"><div className="grid gap-0.5"><h3 className="text-[15px] font-semibold text-ink">Thông báo chung</h3><p className="text-[13px] text-ink-3">Mọi nhân sự đều nhìn thấy</p></div><Badge tone="neutral">Công ty</Badge></header>
        <div className="grid gap-2 border-b border-line bg-surface-2 p-3 sm:grid-cols-2">
          {data.general.guides.map((guide) => <button key={guide.id} className="flex cursor-pointer items-start gap-3 rounded-lg! border border-line bg-surface p-3 text-left shadow-xs transition-colors hover:border-line-2" onClick={() => onNavigate(guide.target)}><span className={cx(tile, 'bg-primary-transparent text-primary ring-primary/20')}><AppIcon name={guide.id === 'profile' ? 'profile' : guide.id === 'security' ? 'admin' : 'share'} size={16}/></span><span className="grid min-w-0 gap-0.5"><strong className="text-[13px] font-semibold text-ink">{guide.title}</strong><small className="text-xs text-ink-3">{guide.body}</small></span></button>)}
        </div>
        <div className="grid gap-0.5 p-2">
          {data.general.company_posts.length === 0 ? <EmptyState icon="feed" title="Chưa có thông báo công ty" description="Bài viết phạm vi công ty sẽ xuất hiện tại đây."/> : data.general.company_posts.map((post) => <button key={post.uuid} className={row} onClick={() => onNavigate('feed')}>
            <Avatar name={post.author_name.slice(0, 2).toUpperCase()} seed={post.author_code || post.author_name} size={32}/><span className="grid min-w-0 gap-0.5"><span className="flex flex-wrap items-center gap-1.5 text-xs text-ink-3">{post.is_official && <Badge tone="primary" dot={false}>Chính thức</Badge>}<span className="tabular-nums">{post.author_name} · {when(post.created_at)}</span></span><strong className="line-clamp-2 text-[13px] font-medium text-ink">{post.content || `Bài viết có ${post.attachment_count} file đính kèm`}</strong></span>
          </button>)}
        </div>
      </section>
      <section className={cx(surface, 'min-w-0')}>
        <header className="flex items-start justify-between gap-3 border-b border-line px-5 py-3.5"><div className="grid gap-0.5"><h3 className="text-[15px] font-semibold text-ink">Thông báo riêng</h3><p className="text-[13px] text-ink-3">Chỉ dành cho tài khoản này</p></div>{data.private.unread_count > 0 && <Button size="sm" variant="ghost" icon="check" onClick={readAll}>Đánh dấu đã đọc</Button>}</header>
        {(actionError || data.private.warnings.length > 0) && <div className="grid gap-2 border-b border-line p-3">
          {actionError && <div role="status" className="rounded-lg border border-danger/20 bg-danger-transparent px-3 py-2 text-[13px] text-danger">{actionError}</div>}
          {data.private.warnings.map((warning) => <button key={warning.id} className="flex cursor-pointer items-start gap-3 rounded-lg! border border-warning/25 bg-warning-transparent p-3 text-left" onClick={() => onNavigate(warning.target)}><span className="text-warning"><AppIcon name="admin" size={16}/></span><span className="grid gap-0.5"><strong className="text-[13px] font-semibold text-ink">{warning.title}</strong><small className="text-xs text-ink-2">{warning.body}</small></span></button>)}
        </div>}
        <div className="grid gap-0.5 p-2">
          {data.private.notifications.length === 0 ? <EmptyState icon="check" title="Bạn đã xử lý hết" description="Task, đơn nghỉ và tương tác liên quan sẽ xuất hiện tại đây."/> : data.private.notifications.map((item) => <button key={item.uuid} className={cx(row, !item.is_read && 'bg-primary-transparent/50')} onClick={() => openNotification(item)}>
            <span className={cx(tile, item.is_read ? 'bg-surface-2 text-ink-3 ring-line' : 'bg-surface text-primary ring-primary/25')}><AppIcon name={item.kind === 'task' ? 'tasks' : item.kind === 'goal' ? 'goal' : item.kind === 'leave' ? 'leave' : item.kind === 'account' ? 'profile' : item.kind === 'approval' ? 'requests' : 'feed'} size={16}/></span>
            <span className="grid min-w-0 flex-1 gap-0.5"><span className="text-[11px] text-ink-3 tabular-nums">{item.kind_label} · {when(item.created_at)}</span><strong className={cx('text-[13px]', item.is_read ? 'font-medium text-ink-2' : 'font-semibold text-ink')}>{item.title}</strong>{item.body && <small className="line-clamp-2 text-xs text-ink-3">{item.body}</small>}</span>{!item.is_read && <><span className="sr-only">Chưa đọc</span><i aria-hidden="true" className="mt-1.5 size-2 shrink-0 rounded-full bg-primary"/></>}
          </button>)}
        </div>
      </section>
    </div>
  </div>
}
