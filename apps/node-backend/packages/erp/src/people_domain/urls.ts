// Port of people_domain/urls.py: DefaultRouter with employees, teams, access and audit under api/v1/people/
// (config/urls.py include). Routes follow the router order: list, list-level actions, detail, detail actions.
// Not ported: the format-suffix variants (<route>.json) the DefaultRouter also adds.
import type { App } from '@mrerp/core'
import { APIRootView, AccessViewSet, AuditViewSet, EmployeeViewSet, TeamViewSet } from './views.js'

const P = '/api/v1/people/'

export function register(app: App): void {
  app.mount(P, APIRootView)
  // router.register("employees", EmployeeViewSet)
  app.mount(`${P}employees/`, EmployeeViewSet.list)
  app.mount(`${P}employees/export-csv/`, EmployeeViewSet.export_csv)
  app.mount(`${P}employees/import-csv/`, EmployeeViewSet.import_csv)
  app.mount(`${P}employees/me/`, EmployeeViewSet.me)
  app.mount(`${P}employees/me/change-password/`, EmployeeViewSet.change_password)
  app.mount(`${P}employees/<pk>/`, EmployeeViewSet.detail)
  app.mount(`${P}employees/<pk>/account/handover/`, EmployeeViewSet.handover_account)
  app.mount(`${P}employees/<pk>/account/lock/`, EmployeeViewSet.lock_account)
  app.mount(`${P}employees/<pk>/account/provision/`, EmployeeViewSet.provision_account)
  app.mount(`${P}employees/<pk>/account/reset-password/`, EmployeeViewSet.reset_password)
  app.mount(`${P}employees/<pk>/account/retry/`, EmployeeViewSet.retry_account)
  app.mount(`${P}employees/<pk>/account/unlock/`, EmployeeViewSet.unlock_account)
  app.mount(`${P}employees/<pk>/employment/`, EmployeeViewSet.employment)
  app.mount(`${P}employees/<pk>/history/`, EmployeeViewSet.history)
  app.mount(`${P}employees/<pk>/membership/`, EmployeeViewSet.membership)
  app.mount(`${P}employees/<pk>/promote/`, EmployeeViewSet.promote)
  // router.register("teams", TeamViewSet)
  app.mount(`${P}teams/`, TeamViewSet.list)
  app.mount(`${P}teams/<pk>/`, TeamViewSet.detail)
  app.mount(`${P}teams/<pk>/archive/`, TeamViewSet.archive)
  app.mount(`${P}teams/<pk>/leaders/`, TeamViewSet.leaders)
  app.mount(`${P}teams/<pk>/leaders/<employee_uuid>/`, TeamViewSet.remove_leader)
  // router.register("access", AccessViewSet)
  app.mount(`${P}access/`, AccessViewSet.list)
  app.mount(`${P}access/bundle/`, AccessViewSet.bundle)
  // router.register("audit", AuditViewSet)
  app.mount(`${P}audit/`, AuditViewSet.list)
}

export const urlpatterns = [register]
