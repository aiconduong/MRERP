import type { ApprovalLevel, ApprovalRequest } from '../types'

export const KINDS = [
  { value: 'payment_request', label: 'Đề nghị chi tiền', icon: 'coins' },
  { value: 'payment_approval', label: 'Phê duyệt thanh toán', icon: 'receipt' },
  { value: 'signature', label: 'Trình ký', icon: 'signature' },
  { value: 'other', label: 'Khác', icon: 'more' },
] as const
export const GROUPS = [
  { value: 'need', label: 'Nhu yếu phẩm' },
  { value: 'device', label: 'Thiết bị' },
  { value: 'resource', label: 'Tài nguyên' },
] as const
export const LEVELS: { value: ApprovalLevel; label: string }[] = [
  { value: 'high', label: 'Quan trọng' },
  { value: 'medium', label: 'Gần gấp' },
  { value: 'low', label: 'Bình thường' },
]
export const STEP_LABELS = ['Leader xác nhận', 'Thủ quỹ kiểm tra', 'CEO đồng ý', 'Kế toán trưởng duyệt cuối']

export const money = (value: number | null) => value == null ? '—' : `${value.toLocaleString('vi-VN')} ₫`
export const short = (value: number | null) => !value ? '—' : value >= 1e9
  ? `${(value / 1e9).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} tỷ`
  : `${(value / 1e6).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} tr`
export const levelLabel = (value: ApprovalLevel | null) => LEVELS.find(l => l.value === value)?.label ?? ''

export function dayMonth(value: string) {
  const [y, m, d] = value.slice(0, 10).split('-')
  return `${d}/${m}${y ? `/${y}` : ''}`
}
export function clock(value: string) {
  return new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' }).format(new Date(value))
}

function today() {
  const now = new Date()
  return new Date(now.getFullYear(), now.getMonth(), now.getDate())
}

/** Days left until the date payment is needed; a paid-already request has none. */
export function due(item: Pick<ApprovalRequest, 'kind' | 'due_date' | 'status'>): { text: string; tone: '' | 'today' | 'over' | 'muted' } {
  if (item.kind === 'payment_approval') return { text: 'Đã chi trước', tone: 'muted' }
  if (!item.due_date) return { text: '—', tone: 'muted' }
  if (item.status === 'approved' || item.status === 'cancelled') return { text: dayMonth(item.due_date).slice(0, 5), tone: 'muted' }
  const [y, m, d] = item.due_date.split('-').map(Number)
  const days = Math.round((new Date(y, m - 1, d).getTime() - today().getTime()) / 864e5)
  if (days < 0) return { text: `Quá ${-days} ngày`, tone: 'over' }
  if (days === 0) return { text: 'Hôm nay', tone: 'today' }
  if (days === 1) return { text: 'Ngày mai', tone: '' }
  return { text: `Còn ${days} ngày`, tone: '' }
}

export function statusText(item: ApprovalRequest) {
  if (item.status === 'in_review') return `${item.step_label}${item.round > 1 ? ` · lần ${item.round}` : ''}`
  return item.status_label
}
export const statusTone = (item: ApprovalRequest) => ({ in_review: 'wait', rejected: 'bad', approved: 'ok', cancelled: 'off' } as const)[item.status]
export const typeLine = (item: ApprovalRequest) => `${item.kind_label}${item.group_label ? ` · ${item.group_label}` : ''}`

export function errorText(reason: unknown, fallback = 'Có lỗi xảy ra.') {
  return reason instanceof Error ? reason.message : fallback
}
export const notifyChanged = () => window.dispatchEvent(new Event('mrerp:notifications-changed'))
