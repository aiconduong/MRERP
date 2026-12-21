// Port of leave_domain/urls.py: DefaultRouter with requests, attendance, actual-attendance, attendance-imports and
// team-boards under api/v1/leave/ (config/urls.py include). Routes follow the router order: list, list-level actions,
// detail, detail actions. Not ported: the format-suffix variants (<route>.json) the DefaultRouter also adds.
import { type App, defineView } from '@mrerp/core'
import { ActualAttendanceViewSet, AttendanceImportViewSet } from './actual_attendance.js'
import { CompanyDayViewSet } from './company_days.js'
import { RemoteGrantViewSet } from './remote.js'
import { TeamAttendanceViewSet } from './team_attendance.js'
import { AttendanceViewSet, LeaveRequestViewSet } from './views.js'

const P = '/api/v1/leave/'

/** DefaultRouter API root: list route of every registered viewset. */
export const APIRootView = defineView({
  get(ctx) {
    const base = `${ctx.secure ? 'https' : 'http'}://${ctx.host}${P}`
    return {
      requests: `${base}requests/`, attendance: `${base}attendance/`, 'actual-attendance': `${base}actual-attendance/`,
      'attendance-imports': `${base}attendance-imports/`, 'team-boards': `${base}team-boards/`,
    }
  },
})

export function register(app: App): void {
  app.mount(P, APIRootView)
  // router.register("requests", LeaveRequestViewSet, basename="leave-request")
  app.mount(`${P}requests/`, LeaveRequestViewSet.list)
  app.mount(`${P}requests/approver-options/`, LeaveRequestViewSet.approver_options)
  app.mount(`${P}requests/calendar/`, LeaveRequestViewSet.calendar)
  app.mount(`${P}requests/<pk>/`, LeaveRequestViewSet.detail)
  app.mount(`${P}requests/<pk>/review/`, LeaveRequestViewSet.review)
  app.mount(`${P}requests/<pk>/cancel/`, LeaveRequestViewSet.cancel)
  // ADR-0164: Ngày nghỉ chung (HR / CEO)
  app.mount(`${P}company-days/`, CompanyDayViewSet.list)
  app.mount(`${P}company-days/<pk>/`, CompanyDayViewSet.detail)
  // ADR-0164: Làm remote (the Leader opens a day first)
  app.mount(`${P}remote-grants/`, RemoteGrantViewSet.list)
  app.mount(`${P}remote-grants/<pk>/`, RemoteGrantViewSet.detail)
  // router.register("attendance", AttendanceViewSet, basename="attendance")
  app.mount(`${P}attendance/`, AttendanceViewSet.list)
  app.mount(`${P}attendance/adjust/`, AttendanceViewSet.adjust)
  // router.register("actual-attendance", ActualAttendanceViewSet, basename="actual-attendance")
  app.mount(`${P}actual-attendance/`, ActualAttendanceViewSet.list)
  app.mount(`${P}actual-attendance/<pk>/month-summary/`, ActualAttendanceViewSet.month_summary)
  // router.register("attendance-imports", AttendanceImportViewSet, basename="attendance-import")
  app.mount(`${P}attendance-imports/`, AttendanceImportViewSet.list)
  app.mount(`${P}attendance-imports/options/`, AttendanceImportViewSet.options)
  app.mount(`${P}attendance-imports/pending/`, AttendanceImportViewSet.pending)
  app.mount(`${P}attendance-imports/preview/`, AttendanceImportViewSet.preview)
  app.mount(`${P}attendance-imports/<pk>/commit/`, AttendanceImportViewSet.commit)
  app.mount(`${P}attendance-imports/<pk>/exclude-row/`, AttendanceImportViewSet.exclude_row)
  app.mount(`${P}attendance-imports/<pk>/save_mapping/`, AttendanceImportViewSet.save_mapping)
  // router.register("team-boards", TeamAttendanceViewSet, basename="team-attendance-board")
  app.mount(`${P}team-boards/`, TeamAttendanceViewSet.list)
  app.mount(`${P}team-boards/options/`, TeamAttendanceViewSet.options)
  app.mount(`${P}team-boards/roster/`, TeamAttendanceViewSet.roster)
  app.mount(`${P}team-boards/upload-preview/`, TeamAttendanceViewSet.upload_preview)
  app.mount(`${P}team-boards/<pk>/`, TeamAttendanceViewSet.detail)
  app.mount(`${P}team-boards/<pk>/download/`, TeamAttendanceViewSet.download)
  app.mount(`${P}team-boards/<pk>/preview-file/`, TeamAttendanceViewSet.preview_file)
  app.mount(`${P}team-boards/<pk>/publish/`, TeamAttendanceViewSet.publish)
}

export const urlpatterns = [register]
