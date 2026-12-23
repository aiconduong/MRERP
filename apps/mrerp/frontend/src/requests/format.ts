import type { ApprovalLevel, ApprovalRequest } from '../types'

/** Kinds a new request can take (ADR-0187). */
export const KINDS = [
  { value: 'buy_digital', label: 'Mua nguyên liệu số', group: 'money', icon: 'coins' },
  { value: 'buy_hard', label: 'Mua nguyên liệu cứng', group: 'money', icon: 'coins' },
  { value: 'buy_device', label: 'Mua trang thiết bị', group: 'money', icon: 'receipt' },
  { value: 'buy_admin', label: 'Mua đồ hành chính', group: 'money', icon: 'receipt' },
  { value: 'reimburse', label: 'Đề nghị duyệt chi', group: 'money', icon: 'receipt' },
  { value: 'advance', label: 'Đề nghị tạm ứng', group: 'money', icon: 'coins' },
  { value: 'doc_sign', label: 'Ký văn bản', group: 'other', icon: 'signature' },
  { value: 'proposal', label: 'Đề xuất chủ trương', group: 'other', icon: 'signature' },
  { value: 'general', label: 'Khác', group: 'other', icon: 'more' },
] as const
/** Short names for the route line under the form. */
export const STEP_SHORT: Record<string, string> = {
  leader: 'Leader', treasurer: 'Thủ quỹ', ceo: 'CEO', chief: 'Kế toán trưởng', buyer: 'Bộ phận mua', leader_quote: 'Leader chọn báo giá',
  assistant: 'Trợ lý', purchase_head: 'Trưởng bộ phận mua', receive: 'Kế toán nhận', payment_acc: 'KT thanh toán', general_acc: 'KT tổng hợp', cashier: 'Thủ quỹ chi', lock: 'KTT khoá',
  boss: 'Sếp', hr_check: 'HCNS kiểm tra', hr_pay: 'HCNS chi',
}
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
  if (item.status === 'approved' || item.status === 'cancelled' || item.status === 'refused') return { text: dayMonth(item.due_date).slice(0, 5), tone: 'muted' }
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
export const statusTone = (item: Pick<ApprovalRequest, 'status'>) => ({ in_review: 'wait', rejected: 'bad', approved: 'ok', cancelled: 'off', refused: 'bad' } as const)[item.status]
export const typeLine = (item: ApprovalRequest) => `${item.kind_label}${item.group_label ? ` · ${item.group_label}` : ''}${item.category_name ? ` · ${item.category_name}` : ''}${item.parent_code ? ` · theo ${item.parent_code}` : ''}`

export function errorText(reason: unknown, fallback = 'Có lỗi xảy ra.') {
  return reason instanceof Error ? reason.message : fallback
}
export const notifyChanged = () => window.dispatchEvent(new Event('mrerp:notifications-changed'))
