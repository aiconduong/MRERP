import type { ApprovalKind, ApprovalLevel, ApprovalRequest } from '../types'

/** Kinds of the new flow (ADR-0195, ADR-0196). The form offers those in `creatable`: `advance` only to a fund keeper. */
export const KINDS: { value: ApprovalKind; label: string; group: 'money' | 'other'; hint: string }[] = [
  { value: 'buy_material', label: 'Nguyên liệu', group: 'money', hint: 'Domain, voice, email, BM, AI, sách' },
  { value: 'buy_device', label: 'Thiết bị', group: 'money', hint: 'Màn hình, chuột, ổ cứng, bàn phím' },
  { value: 'buy_admin', label: 'Đồ dùng hành chính', group: 'money', hint: 'Văn phòng phẩm, đồ chung' },
  { value: 'buy_other', label: 'Khoản khác', group: 'money', hint: 'Không thuộc các loại trên' },
  { value: 'advance', label: 'Đề nghị tạm ứng', group: 'money', hint: 'Xin thêm tiền cho quỹ bạn giữ' },
  { value: 'doc_sign', label: 'Ký văn bản', group: 'other', hint: 'Đính kèm văn bản cần ký' },
  { value: 'proposal', label: 'Đề xuất chủ trương', group: 'other', hint: 'Xin ý kiến trước khi làm' },
  { value: 'general', label: 'Khác', group: 'other', hint: 'Việc không có tiền đi ra' },
]
/** Short names for the route line under the form. */
export const STEP_SHORT: Record<string, string> = {
  leader: 'Leader', treasurer: 'Thủ quỹ', ceo: 'CEO', chief: 'Kế toán trưởng', buyer: 'Bộ phận mua', leader_quote: 'Leader chọn báo giá',
  assistant: 'Trợ lý', purchase_head: 'Trưởng bộ phận mua', receive: 'Kế toán nhận', payment_acc: 'KT thanh toán', general_acc: 'KT tổng hợp', cashier: 'Thủ quỹ chi', lock: 'KTT khoá',
  boss: 'Sếp', hr_check: 'HCNS kiểm tra', hr_pay: 'Chi tiền',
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
/** A fund in a list of choices; the balance only when the server tells it. */
export const fundOption = (fund: { name: string; amount: number | null }) => fund.amount == null ? fund.name : `${fund.name} · còn ${money(fund.amount)}`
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

/** Today on this machine as YYYY-MM-DD, for date inputs. */
export function localToday() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function today() {
  const now = new Date()
  return new Date(now.getFullYear(), now.getMonth(), now.getDate())
}

/** Days left until the date payment is needed; a paid-already request shows the day it was paid and is never late. */
export function due(item: Pick<ApprovalRequest, 'kind' | 'due_date' | 'status' | 'already_paid'>): { text: string; tone: '' | 'today' | 'over' | 'muted' } {
  if (item.kind === 'payment_approval') return { text: 'Đã chi trước', tone: 'muted' }
  if (!item.due_date) return { text: '—', tone: 'muted' }
  if (item.already_paid || item.status === 'approved' || item.status === 'cancelled' || item.status === 'refused') return { text: dayMonth(item.due_date).slice(0, 5), tone: 'muted' }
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
