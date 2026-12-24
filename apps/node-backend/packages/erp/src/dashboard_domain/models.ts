// Port of dashboard_domain/models.py: Notification (table dashboard_domain_notification, Meta.ordering ["-created_at"]).

/** Notification.Kind */
export const Notification_Kind = {
  feed: 'Bảng tin',
  task: 'Công việc',
  goal: 'Mục tiêu',
  leave: 'Nghỉ phép',
  account: 'Tài khoản',
  recruitment: 'Tuyển dụng',
  performance: 'Đánh giá nhân sự',
  document: 'Tài liệu',
  recognition: 'Ghi nhận',
  approval: 'Yêu cầu',
  report: 'Báo cáo',
  feedback: 'Góp ý',
  chat: 'Tin nhắn',
} as const
export type NotificationKindValue = keyof typeof Notification_Kind

/** Notification.Kind.FEED etc. (attribute access in Python). */
export const Kind = {
  FEED: 'feed', TASK: 'task', GOAL: 'goal', LEAVE: 'leave', ACCOUNT: 'account', RECRUITMENT: 'recruitment',
  PERFORMANCE: 'performance', DOCUMENT: 'document', RECOGNITION: 'recognition', APPROVAL: 'approval', FEEDBACK: 'feedback', CHAT: 'chat',
} as const

export interface Notification {
  uuid: string
  recipient_id: string
  kind: string
  title: string
  body: string
  target_type: string
  target_uuid: string | null
  deduplication_key: string | null
  read_at: string | null
  created_at: string
}

/** NOTIFICATION_KIND_CHOICES = Notification.Kind.choices */
export const NOTIFICATION_KIND_CHOICES: [string, string][] = Object.entries(Notification_Kind)

/** Notification.is_read */
export const is_read = (n: Pick<Notification, 'read_at'>): boolean => n.read_at !== null && n.read_at !== undefined

/** get_kind_display(): the label, or the raw value when it is not a known choice. */
export const get_kind_display = (n: Pick<Notification, 'kind'>): string =>
  (Notification_Kind as Record<string, string>)[n.kind] ?? n.kind
