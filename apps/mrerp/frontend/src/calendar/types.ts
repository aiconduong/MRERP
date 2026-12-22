/* Lịch (ADR-0145, copy of work.mrecom.vn): JSON shapes of /api/v1/calendar/. Field names are work.mrecom's; ids are uuid strings. */

/** kind 'checkin': always repeats by day, week or month, and each turn asks for that report (Báo cáo). */
export type CalendarType = { id: string; name: string; color: string; kind?: 'checkin' | null }

export type CalendarPerson = { id: string; full_name: string; avatar: string | null; position?: string | null; department_name?: string | null }

export type RsvpStatus = 'accepted' | 'declined' | 'pending'

export type Attendee = { user_id: string; status: RsvpStatus; full_name: string; avatar: string | null }

export type EventAttachment = { id: string; kind: 'file' | 'doc' | 'link'; title: string; url: string; mime_type?: string | null; size?: number | null; document_id?: string | null }

/** Lặp lại như Google Lịch. days: 0 = Chủ nhật … 6 = Thứ bảy (chỉ dùng với 'days'). until: ngày cuối, có thể trống. */
export type Recurrence = { freq: 'daily' | 'weekly' | 'monthly' | 'days'; days?: number[]; until?: string | null }

export type CalendarEvent = {
  id: string
  title: string
  description: string | null
  type_id: string | null
  type_name: string | null
  type_color: string | null
  type_kind?: 'checkin' | null
  start_at: string
  end_at: string
  all_day: number | boolean
  location: string | null
  meeting_link: string | null
  reminder_minutes: number | null
  created_by: string
  creator_name: string | null
  creator_avatar: string | null
  attendees: Attendee[]
  attachments: EventAttachment[]
  attachment_count: number
  is_owner: number | boolean
  can_edit: number | boolean
  my_status: RsvpStatus | null
  recurrence?: Recurrence | null
}

/** Staged attachment that is sent with POST/PUT (`attachments_add`). `title` is only for display. */
export type StagedAttachment = { kind: 'doc'; document_id: string; title: string } | { kind: 'link'; url: string; title: string }

export type EventBody = {
  title: string
  description: string
  type_id: string | null
  start_at: string
  end_at: string
  all_day: boolean
  location: string
  meeting_link: string
  reminder_minutes: number
  attendee_ids: string[]
  attachments_add: StagedAttachment[]
  removed_attachment_ids?: string[]
  recurrence: Recurrence | null
}

/** Prefill when creating from the grid (slot / all-day row / month cell). */
export type EventInitial = { start_at: string; end_at: string; all_day?: boolean }
