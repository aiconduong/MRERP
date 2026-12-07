// Port of leave_domain/models.py: row shapes of the leave_domain_* tables (dates are 'YYYY-MM-DD', timestamps the
// raw Postgres text, uuids lowercase strings). Django defaults live here because the database has none.

/** LeaveRequest.Status */
export const LeaveRequest_Status = { PENDING: 'pending', APPROVED: 'approved', REJECTED: 'rejected' } as const
/** LeaveRequest.Status choices {value: label} */
export const LEAVE_STATUS_LABELS: Record<string, string> = { pending: 'Chờ duyệt', approved: 'Đã duyệt', rejected: 'Từ chối' }
export const PERIOD_CHOICES: Record<string, string> = { am: 'Sáng', pm: 'Chiều' }

/** leave_domain_leaverequest (Meta.ordering = ['-created_at']) */
export interface LeaveRequest {
  created_at: string
  updated_at: string
  uuid: string
  requester_id: string
  requester_team_id: string | null
  start_date: string
  end_date: string
  start_period: string
  end_period: string
  reason: string
  assigned_approver_id: string | null
  status: string
  reviewer_id: number | null
  review_note: string
  reviewed_at: string | null
  version: number
}
export const LeaveRequest_ordering = 'created_at DESC'

/** LeaveRequest.__str__ */
export const LeaveRequest_str = (lr: LeaveRequest, requesterCode: string) => `${requesterCode}: ${lr.start_date}–${lr.end_date}`

/** leave_domain_publicholiday (ordering ['date']) */
export interface PublicHoliday {
  created_at: string
  updated_at: string
  uuid: string
  date: string
  name: string
  source: string
  is_active: boolean
}

/** leave_domain_attendanceadjustment (ordering ['-month', 'employee__employee_code']) */
export interface AttendanceAdjustment {
  created_at: string
  updated_at: string
  uuid: string
  employee_id: string
  /** Luôn là ngày đầu tháng. */
  month: string
  days: number
  reason: string
  adjusted_by_id: number
}

/** leave_domain_attendanceimport (ordering ['-created_at']) */
export interface AttendanceImport {
  created_at: string
  updated_at: string
  uuid: string
  filename: string
  sha256: string
  month: string
  source: any
  baseline: Record<string, any>
  mappings: Record<string, any>
  imported_by_id: number
  committed_at: string | null
  replaced_count: number
}

/** leave_domain_attendanceemployeemapping */
export interface AttendanceEmployeeMapping {
  id: number
  created_at: string
  updated_at: string
  source_code: string
  employee_id: string
}

/** leave_domain_attendancerecord (ordering ['employee__employee_code', 'date']) */
export interface AttendanceRecord {
  created_at: string
  updated_at: string
  uuid: string
  employee_id: string
  date: string
  data: Record<string, any>
  batch_id: string
  version: number
}

/** leave_domain_teamattendanceboard */
export interface TeamAttendanceBoard {
  created_at: string
  updated_at: string
  uuid: string
  team_id: string
  month: string
  period: string
  version: number
}

/** leave_domain_teamattendancepublication (ordering ['-published_at', '-created_at']) */
export interface TeamAttendancePublication {
  created_at: string
  updated_at: string
  uuid: string
  board_id: string
  title: string
  note: string
  filename: string
  storage_key: string
  file_deleted_at: string | null
  content_type: string
  size: number
  preview: Record<string, any>
  attendance_import_id: string | null
  created_by_id: number
  published_at: string | null
  baseline_version: number
  version: number
}
/** Django orders "-published_at" with NULLs first (Postgres DESC default). */
export const TeamAttendancePublication_ordering = 'published_at DESC, created_at DESC'

/** Meta.permissions of the app, "leave_domain.<codename>". */
export const PERMISSIONS = [
  'submit_leave_request', 'view_own_leave_request', 'review_team_leave_request', 'review_leader_leave_request',
  'view_company_attendance', 'adjust_company_attendance', 'import_attendance', 'view_own_actual_attendance',
  'view_team_actual_attendance', 'view_team_attendance_board', 'view_company_attendance_board', 'publish_team_attendance_board',
] as const
