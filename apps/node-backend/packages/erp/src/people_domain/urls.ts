// Port of people_domain/urls.py: DefaultRouter with employees, teams, access and audit under api/v1/people/
// (config/urls.py include). Routes follow the router order: list, list-level actions, detail, detail actions.
// Not ported: the format-suffix variants (<route>.json) the DefaultRouter also adds.
import type { App } from '@mrerp/core'
import { AvatarListView, AvatarTakeDownView, AvatarView, MyAvatarView } from './avatars.js'
import { CRMPauseView } from './crm_pause.js'
import { ProfileApprovalsView, ProfileReturnView } from './profile_approval.js'
import { APIRootView, AccessViewSet, AdminMatrixViewSet, AuditViewSet, EmployeeViewSet, TeamViewSet } from './views.js'

const P = '/api/v1/people/'

export function register(app: App): void {
  app.mount(P, APIRootView)
  // router.register("employees", EmployeeViewSet)
  app.mount(`${P}employees/`, EmployeeViewSet.list)
  app.mount(`${P}employees/export-csv/`, EmployeeViewSet.export_csv)
  app.mount(`${P}employees/import-csv/`, EmployeeViewSet.import_csv)
  app.mount(`${P}employees/me/`, EmployeeViewSet.me)
  app.mount(`${P}employees/me/change-password/`, EmployeeViewSet.change_password)
  app.mount(`${P}employees/me/confirm/`, EmployeeViewSet.confirm_profile)
  app.mount(`${P}employees/me/bank-qr/`, EmployeeViewSet.my_bank_qr)
  // ADR-0179: ảnh đại diện
  app.mount(`${P}avatars/`, AvatarListView)
  app.mount(`${P}employees/me/avatar/`, MyAvatarView)
  app.mount(`${P}employees/<pk>/avatar/`, AvatarView)
  app.mount(`${P}employees/<pk>/avatar/take-down/`, AvatarTakeDownView)
  app.mount(`${P}employees/<pk>/`, EmployeeViewSet.detail)
  app.mount(`${P}employees/<pk>/account/handover/`, EmployeeViewSet.handover_account)
  app.mount(`${P}employees/<pk>/account/lock/`, EmployeeViewSet.lock_account)
  app.mount(`${P}employees/<pk>/account/provision/`, EmployeeViewSet.provision_account)
  app.mount(`${P}employees/<pk>/account/reset-password/`, EmployeeViewSet.reset_password)
  app.mount(`${P}employees/<pk>/account/retry/`, EmployeeViewSet.retry_account)
  app.mount(`${P}employees/<pk>/account/unlock/`, EmployeeViewSet.unlock_account)
  app.mount(`${P}employees/<pk>/employment/`, EmployeeViewSet.employment)
  app.mount(`${P}employees/<pk>/history/`, EmployeeViewSet.history)
  app.mount(`${P}employees/<pk>/bank-qr/`, EmployeeViewSet.bank_qr)
  app.mount(`${P}employees/<pk>/membership/`, EmployeeViewSet.membership)
  // ADR-0168: second Team and Nhật ký sự nghiệp
  app.mount(`${P}employees/<pk>/extra-team/`, EmployeeViewSet.extra_team)
  app.mount(`${P}employees/<pk>/career/`, EmployeeViewSet.career)
  app.mount(`${P}employees/<pk>/career/<entry>/`, EmployeeViewSet.career_entry)
  app.mount(`${P}employees/<pk>/promote/`, EmployeeViewSet.promote)
  app.mount(`${P}profile-approvals/`, ProfileApprovalsView)
  app.mount(`${P}profile-approvals/<pk>/return/`, ProfileReturnView)
  // router.register("teams", TeamViewSet)
  app.mount(`${P}teams/`, TeamViewSet.list)
  app.mount(`${P}teams/<pk>/`, TeamViewSet.detail)
  app.mount(`${P}teams/<pk>/archive/`, TeamViewSet.archive)
  app.mount(`${P}teams/<pk>/logo/`, TeamViewSet.logo)
  app.mount(`${P}teams/<pk>/blocks/`, TeamViewSet.blocks)
  app.mount(`${P}teams/<pk>/leaders/`, TeamViewSet.leaders)
  app.mount(`${P}teams/<pk>/leaders/<employee_uuid>/`, TeamViewSet.remove_leader)
  // ADR-0161: Quản trị hệ thống (overview, permission matrix, extra roles)
  app.mount(`${P}admin/overview/`, AdminMatrixViewSet.overview)
  app.mount(`${P}admin/matrix/`, AdminMatrixViewSet.matrix)
  app.mount(`${P}admin/matrix/cell/`, AdminMatrixViewSet.cell)
  app.mount(`${P}admin/roles/<key>/members/`, AdminMatrixViewSet.members)
  app.mount(`${P}admin/grants/`, AdminMatrixViewSet.grants)
  app.mount(`${P}admin/grants/<uuid:grant_uuid>/revoke/`, AdminMatrixViewSet.grantRevoke)
  // ADR-0166: Tạm dừng CRM (everyone reads the state, CEO/Admin change it)
  app.mount(`${P}crm-pause/`, CRMPauseView)
  // router.register("access", AccessViewSet)
  app.mount(`${P}access/`, AccessViewSet.list)
  app.mount(`${P}access/bundle/`, AccessViewSet.bundle)
  // router.register("audit", AuditViewSet)
  app.mount(`${P}audit/`, AuditViewSet.list)
}

export const urlpatterns = [register]
