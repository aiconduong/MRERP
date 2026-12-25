import type { ApprovalKind, ApprovalRequest, ApprovalSigner } from '../types'

/** Every kind (ADR-0205, ADR-0206). The form offers those in `creatable`: `advance` only to a fund keeper. */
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
/** The approvers of a signing request, by name (ADR 20261225-bo-quy-trinh-yeu-cau-cu). Purchases and tạm ứng say "Sếp duyệt". */
export const SIGNERS: Record<ApprovalSigner, string> = { director: 'Chị Hương', ceo: 'Anh Quý' }

export const money = (value: number | null) => value == null ? '—' : `${value.toLocaleString('vi-VN')} ₫`
/** A fund in a list of choices; the balance only when the server tells it. */
export const fundOption = (fund: { name: string; amount: number | null }) => fund.amount == null ? fund.name : `${fund.name} · còn ${money(fund.amount)}`
export const short = (value: number | null) => !value ? '—' : value >= 1e9
  ? `${(value / 1e9).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} tỷ`
  : `${(value / 1e6).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} tr`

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
export function due(item: Pick<ApprovalRequest, 'due_date' | 'status' | 'already_paid'>): { text: string; tone: '' | 'today' | 'over' | 'muted' } {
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

export function errorText(reason: unknown, fallback = 'Có lỗi xảy ra.') {
  return reason instanceof Error ? reason.message : fallback
}
export const notifyChanged = () => window.dispatchEvent(new Event('mrerp:notifications-changed'))
