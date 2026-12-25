import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Avatar as KitAvatar, Button, Select } from '../ui/kit'
import { cx } from '../ui/tw'
import type { TbAssignee, TbField, TbPriority, TbStatus } from './types'

// ─── Vietnamese-safe search (work.mrecom vn/vnIncludes) ────────────────────────────────────────────────────────────
export function vn(value: string | null | undefined) {
  return (value || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[đĐ]/g, (m) => m === 'đ' ? 'd' : 'D').toLowerCase()
}
export const vnIncludes = (haystack: string | null | undefined, needle: string) => vn(haystack).includes(vn(needle))

// ─── Statuses and priorities (same keys, labels and order as work.mrecom) ──────────────────────────────────────────
export type StatusMeta = { key: TbStatus; label: string; badge: string; dot: string; ring: string }
export const STATUSES: StatusMeta[] = [
  { key: 'todo', label: 'Cần làm', badge: 'bg-surface-2 text-ink-2', dot: 'bg-ink-3', ring: 'border-ink-3' },
  { key: 'in_progress', label: 'Đang làm', badge: 'bg-primary-transparent text-primary', dot: 'bg-primary', ring: 'border-primary' },
  { key: 'review', label: 'Chờ duyệt', badge: 'bg-warning-transparent text-warning', dot: 'bg-warning', ring: 'border-warning' },
  { key: 'done', label: 'Hoàn thành', badge: 'bg-success-transparent text-success', dot: 'bg-success', ring: 'border-success' },
  { key: 'on_hold', label: 'Tạm ngừng', badge: 'bg-purple-transparent text-purple', dot: 'bg-purple', ring: 'border-purple' },
  { key: 'cancelled', label: 'Đã hủy', badge: 'bg-danger-transparent text-danger', dot: 'bg-danger', ring: 'border-danger' },
]
export const statusInfo = (key: string | null | undefined) => STATUSES.find((s) => s.key === key) ?? STATUSES[0]

export type PriorityMeta = { key: TbPriority; label: string; color: string }
export const PRIORITIES: PriorityMeta[] = [
  { key: 'low', label: 'Thấp', color: 'text-ink-3' },
  { key: 'normal', label: 'Bình thường', color: 'text-primary' },
  { key: 'high', label: 'Cao', color: 'text-warning' },
  { key: 'urgent', label: 'Khẩn', color: 'text-danger' },
]
export const PRIORITY_ICONS: Record<string, string> = { low: '↓', normal: '→', high: '↑', urgent: '🔥' }
export const priorityInfo = (key: string | null | undefined) => PRIORITIES.find((p) => p.key === key) ?? PRIORITIES[1]

export const PRESET_COLORS = ['#6366f1', '#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#06b6d4', '#ec4899', '#84cc16', '#64748b']
export const PRESET_ICONS = ['📋', '📌', '📁', '💼', '👤', '🎯', '🚀', '📊', '📈', '💡', '🛠️', '🧾', '📝', '📣', '🛒', '📦', '🔑', '🌐', '📱', '💻', '🎨', '🎬', '📷', '🧪', '⚙️', '🔥', '⭐', '✅', '❗', '📅']

// ─── Dates ────────────────────────────────────────────────────────────────────────────────────────────────────────
// Server timestamps carry a zone; due dates are Vietnam local strings ("YYYY-MM-DD" or "YYYY-MM-DDTHH:mm").
export function parseDate(value: string | null | undefined) {
  if (!value) return new Date(NaN)
  const s = value.trim().replace(' ', 'T')
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return new Date(`${s}T00:00:00`)
  return new Date(s)
}

export function timeAgo(value: string | null | undefined) {
  if (!value) return ''
  const d = parseDate(value)
  const diff = Date.now() - d.getTime()
  if (diff < 60000) return 'Vừa xong'
  if (diff < 3600000) return `${Math.floor(diff / 60000)} phút trước`
  if (diff < 86400000) return `${Math.floor(diff / 3600000)} giờ trước`
  if (diff < 7 * 86400000) return `${Math.floor(diff / 86400000)} ngày trước`
  return d.toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' })
}

export function formatStamp(value: string | null | undefined) {
  const d = parseDate(value)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Ho_Chi_Minh' })
}

export type DueInfo = { str: string; color: string; label: string }
export function formatDue(due: string | null | undefined, status: string, completedAt?: string | null): DueInfo | null {
  if (!due) return null
  const d = parseDate(due)
  if (Number.isNaN(d.getTime())) return null
  const str = d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' })
  if (status === 'done') {
    if (completedAt) {
      const lateDays = Math.ceil((parseDate(completedAt).getTime() - d.getTime()) / 86400000)
      if (lateDays > 0) return { str, color: 'text-danger font-semibold', label: `Trễ ${lateDays}d` }
    }
    return { str, color: 'text-success', label: str }
  }
  const days = Math.ceil((d.getTime() - Date.now()) / 86400000)
  if (days < 0) return { str, color: 'text-danger font-semibold', label: `Trễ ${-days}d` }
  if (days === 0) return { str, color: 'text-warning font-semibold', label: 'Hôm nay' }
  if (days <= 2) return { str, color: 'text-warning', label: `Còn ${days}d` }
  return { str, color: 'text-ink-3', label: str }
}

export function formatFileSize(bytes: number | null | undefined) {
  if (!bytes) return ''
  if (bytes < 1024) return `${bytes}B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}KB`
  return `${(bytes / 1024 / 1024).toFixed(1)}MB`
}

export function fileIcon(mime: string | null | undefined) {
  if (mime?.startsWith('image/')) return '🖼️'
  if (mime?.includes('pdf')) return '📄'
  if (mime?.includes('word') || mime?.includes('document')) return '📝'
  if (mime?.includes('sheet') || mime?.includes('excel')) return '📊'
  if (mime?.includes('zip') || mime?.includes('rar')) return '🗜️'
  return '📎'
}

export function parseSchema(raw: TbField[] | string | null | undefined): TbField[] {
  if (Array.isArray(raw)) return raw
  try { const value = JSON.parse(raw || '[]'); return Array.isArray(value) ? value : [] } catch { return [] }
}
export const fieldOptions = (field: TbField) => Array.isArray(field.options) ? field.options : (field.options || '').split(',').map((s) => s.trim()).filter(Boolean)

// ─── Small pieces ─────────────────────────────────────────────────────────────────────────────────────────────────
export const initials = (name: string | null | undefined) => (name || '?').trim().split(/\s+/).slice(-2).map((w) => w[0] ?? '').join('').toUpperCase() || '?'

export function Avatar({ name, seed, size = 24 }: { name?: string | null; seed?: string | null; size?: number }) {
  return <KitAvatar name={initials(name)} seed={seed || name || '?'} size={size}/>
}

export function AssigneeStack({ assignees, max = 4 }: { assignees?: TbAssignee[]; max?: number }) {
  if (!assignees?.length) return null
  const shown = assignees.slice(0, max)
  const extra = assignees.length - max
  return <div className="flex -space-x-1.5">
    {shown.map((a, i) => <span key={a.user_id} style={{ zIndex: shown.length - i }} title={a.full_name || a.username || ''} className="rounded-full ring-2 ring-surface">
      <Avatar name={a.full_name || a.username} seed={a.user_id} size={22}/>
    </span>)}
    {extra > 0 && <span className="grid size-[22px] place-items-center rounded-full bg-surface-2 text-[10px] font-semibold text-ink-2 ring-2 ring-surface">+{extra}</span>}
  </div>
}

/** Group/type icons are stored as emoji (work.mrecom also allowed "ph:*" Phosphor names; those fall back to 📋). */
export function EmojiIcon({ value, size = 18, fallback = '📋' }: { value?: string | null; size?: number; fallback?: string }) {
  const text = value && !value.startsWith('ph:') ? value : fallback
  return <span aria-hidden="true" className="inline-block leading-none" style={{ fontSize: size }}>{text}</span>
}
export const iconText = (value?: string | null) => value && !value.startsWith('ph:') ? value : ''

export function StatusDot({ status, className }: { status: string; className?: string }) {
  return <span className={cx('inline-block size-1.5 shrink-0 rounded-full', statusInfo(status).dot, className)} aria-hidden="true"/>
}

/* Inline icons that AppIcon does not have. */
export const Svg = {
  bell: (filled: boolean) => <svg width="16" height="16" viewBox="0 0 24 24" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 17h5l-1.4-1.4A2 2 0 0 1 18 14.2V11a6 6 0 0 0-4-5.7V5a2 2 0 1 0-4 0v.3C7.7 6.2 6 8.4 6 11v3.2c0 .5-.2 1-.6 1.4L4 17h5m6 0v1a3 3 0 1 1-6 0v-1m6 0H9"/></svg>,
  send: <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M2.01 21 23 12 2.01 3 2 10l15 2-15 2z"/></svg>,
  rows: <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><rect x="3" y="4" width="18" height="6" rx="1.5"/><rect x="3" y="14" width="18" height="6" rx="1.5"/></svg>,
  user: <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4.5 21a7.5 7.5 0 0 1 15 0"/></svg>,
  clipboard: <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V3h6v1M9 11h6M9 15h4"/></svg>,
  pushpin: <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 4h6l-1 6 4 4H6l4-4z"/><path d="M12 14v7"/></svg>,
  users: <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/></svg>,
  back: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="m15 19-7-7 7-7"/></svg>,
}

// ─── Modal shell, confirm dialog, image viewer ────────────────────────────────────────────────────────────────────
// Escape closes only the top-most layer (dialog over dialog over the task panel): one listener, a stack of closers.
const escapeStack: Array<{ close: () => void }> = []
function onEscape(event: KeyboardEvent) {
  if (event.key !== 'Escape' || !escapeStack.length) return
  event.stopPropagation()
  escapeStack[escapeStack.length - 1].close()
}
export function useEscapeLayer(onClose: () => void) {
  const latest = useRef(onClose)
  useEffect(() => { latest.current = onClose }, [onClose])
  useEffect(() => {
    const entry = { close: () => latest.current() }
    escapeStack.push(entry)
    if (escapeStack.length === 1) document.addEventListener('keydown', onEscape, true)
    return () => {
      const index = escapeStack.indexOf(entry)
      if (index >= 0) escapeStack.splice(index, 1)
      if (!escapeStack.length) document.removeEventListener('keydown', onEscape, true)
    }
  }, [])
}

export function Modal({ children, onClose, className, z = 'z-[80]', top = false }: { children: ReactNode; onClose: () => void; className?: string; z?: string; top?: boolean }) {
  useEscapeLayer(onClose)
  return <div className={cx('tw fixed inset-0 flex justify-center bg-black/50 p-4', top ? 'items-start pt-8 max-sm:pt-2' : 'items-center', z)} onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <div role="dialog" aria-modal="true" className={cx('flex max-h-[90vh] w-full animate-pop-in flex-col rounded-xl bg-surface shadow-pop', className)}>{children}</div>
  </div>
}

export function ModalHeader({ title, subtitle, onClose, leading }: { title: ReactNode; subtitle?: ReactNode; onClose: () => void; leading?: ReactNode }) {
  return <div className="flex shrink-0 items-center gap-3 border-b border-line px-5 py-4">
    {leading}
    <div className="min-w-0 flex-1"><h3 className="truncate text-[15px] font-semibold text-ink">{title}</h3>{subtitle && <p className="mt-0.5 truncate text-xs text-ink-3">{subtitle}</p>}</div>
    <button type="button" aria-label="Đóng" onClick={onClose} className="grid size-8 cursor-pointer place-items-center rounded-lg text-ink-3 hover:bg-surface-2 hover:text-ink">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>
    </button>
  </div>
}

type ConfirmRequest = { message: string; confirmLabel?: string; danger?: boolean; resolve: (ok: boolean) => void }
/** work.mrecom uses window.confirm; ERP screens ask inside the app (ADR-0132), so this returns a promise + dialog. */
export function useConfirm(): [(message: string, options?: { confirmLabel?: string; danger?: boolean }) => Promise<boolean>, ReactNode] {
  const [pending, setPending] = useState<ConfirmRequest | null>(null)
  const ask = useCallback((message: string, options?: { confirmLabel?: string; danger?: boolean }) => new Promise<boolean>((resolve) => setPending({ message, ...options, resolve })), [])
  const close = (ok: boolean) => { pending?.resolve(ok); setPending(null) }
  const dialog = pending ? <Modal z="z-[110]" onClose={() => close(false)} className="max-w-sm">
    <div className="px-5 pt-5 pb-4"><p className="text-sm font-medium text-ink">{pending.message}</p></div>
    <div className="flex gap-2 px-5 pb-5">
      <Button className="flex-1" onClick={() => close(false)}>Hủy</Button>
      <Button className="flex-1" variant={pending.danger ? 'danger' : 'primary'} autoFocus onClick={() => close(true)}>{pending.confirmLabel ?? 'Đồng ý'}</Button>
    </div>
  </Modal> : null
  return [ask, dialog]
}

export function ImageViewer({ src, onClose }: { src: string | null; onClose: () => void }) {
  if (!src) return null
  return <div className="tw fixed inset-0 z-[120] flex items-center justify-center bg-black/80 p-6" onClick={onClose}>
    <img src={src} alt="" className="max-h-full max-w-full rounded-lg object-contain shadow-pop"/>
  </div>
}

/** Debounced value, used so the group search does not refetch on every key stroke. */
export function useDebounced<T>(value: T, delay = 300) {
  const [current, setCurrent] = useState(value)
  const first = useRef(true)
  useEffect(() => {
    if (first.current) { first.current = false; return }
    const timer = window.setTimeout(() => setCurrent(value), delay)
    return () => window.clearTimeout(timer)
  }, [value, delay])
  return current
}

// ─── Pagination (work.mrecom components/Pagination: page + per page) ───────────────────────────────────────────
export function Pagination({ page, perPage, total, onPage, onPerPage }: { page: number; perPage: number; total: number; onPage: (page: number) => void; onPerPage: (value: number) => void }) {
  if (total <= 10) return null
  const pages = Math.max(1, Math.ceil(total / perPage))
  const from = (page - 1) * perPage + 1
  const to = Math.min(total, page * perPage)
  const around = Array.from({ length: pages }, (_, i) => i + 1).filter((p) => p === 1 || p === pages || Math.abs(p - page) <= 1)
  return <nav aria-label="Phân trang" className="flex flex-wrap items-center justify-between gap-2 px-1 pt-3 text-xs text-ink-3 tabular-nums">
    <span>Hiển thị <b className="font-semibold text-ink-2">{from}–{to}</b> / {total}</span>
    <div className="flex items-center gap-1">
      <Select aria-label="Số dòng mỗi trang" value={perPage} onChange={(event) => onPerPage(Number(event.target.value))} wrapperClassName="mr-2" className="h-7 rounded-md px-1.5 text-xs!">
        {[10, 20, 50, 100].map((n) => <option key={n} value={n}>{n} / trang</option>)}
      </Select>
      <button type="button" disabled={page <= 1} onClick={() => onPage(page - 1)} className="h-7 cursor-pointer rounded-md border border-line-2 bg-surface px-2 text-ink-2 hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-40">‹</button>
      {around.map((p, i) => <span key={p} className="flex items-center gap-1">
        {i > 0 && around[i - 1] !== p - 1 && <span className="px-0.5">…</span>}
        <button type="button" aria-current={p === page ? 'page' : undefined} onClick={() => onPage(p)} className={cx('h-7 min-w-7 cursor-pointer rounded-md border px-2', p === page ? 'border-ink bg-ink font-semibold text-white' : 'border-line-2 bg-surface text-ink-2 hover:bg-surface-2')}>{p}</button>
      </span>)}
      <button type="button" disabled={page >= pages} onClick={() => onPage(page + 1)} className="h-7 cursor-pointer rounded-md border border-line-2 bg-surface px-2 text-ink-2 hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-40">›</button>
    </div>
  </nav>
}

// Shared control classes (work.mrecom INP / label styles, retuned to the kit tokens).
export const INP = 'w-full rounded-lg! border border-line-2! bg-surface px-3 py-2 text-sm text-ink shadow-xs outline-none! placeholder:text-ink-3 focus:border-primary! focus:shadow-ring disabled:cursor-not-allowed disabled:opacity-50'
export const LABEL = 'mb-1 block text-xs font-semibold tracking-wider text-ink-3 uppercase'
export const LABEL_SOFT = 'mb-1 block text-xs font-semibold text-ink-2'
export const SECTION = 'text-[11px] font-semibold tracking-wider text-ink-3 uppercase'
