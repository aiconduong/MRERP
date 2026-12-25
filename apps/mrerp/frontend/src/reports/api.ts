import type { Recurrence } from '../calendar/types'

// Báo cáo ngày / tuần / tháng (/api/v1/reports/): types shared by its screens.
export type ReportKind = 'day' | 'week' | 'month'
export type ReportFile = { uuid: string; original_name: string; content_type: string; size: number; download_url: string }
/** How a task of Quản lý Task comes back. `since`: the day the repeat counts from. */
export type TaskRepeat = Pick<Recurrence, 'freq' | 'days'> & { since: string }
