import { request } from '../api'
import type { Recurrence } from '../calendar/types'

// Báo cáo ngày / tuần / tháng (/api/v1/reports/): types shared by the screen (deskApi.ts) and the check-ins of Lịch.
export type ReportKind = 'day' | 'week' | 'month'
export type ReportFile = { uuid: string; original_name: string; content_type: string; size: number; download_url: string }
/** How a task of Quản lý Task comes back. `since`: the day the repeat counts from. */
export type TaskRepeat = Pick<Recurrence, 'freq' | 'days'> & { since: string }
/** One turn of a Check-in of Lịch in this period. `sent`: my report of the period was sent. `people`: organiser only. */
export type Checkin = {
  event_id: string; title: string; color: string; date: string; time: string | null; organiser_id: string; organiser_name: string; organiser_code: string
  is_organiser: boolean; sent: boolean; my_report_id: string | null; people?: { id: string; full_name: string; report_id: string | null }[]
}
export const reportsApi = {
  checkins: (kind: ReportKind, date: string) => request<{ checkins: Checkin[] }>(`/api/v1/reports/?kind=${kind}&date=${date}`),
}
