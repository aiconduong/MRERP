// Port of approval_domain/urls.py, included by config/urls.py at "api/v1/approvals/".
// DefaultRouter("requests", OfficialRequestViewSet) adds the list/detail routes, the @action routes and the API root.
// Not ported: the router's format-suffix variants (requests.json, …), see TODO-PORT.md.
import type { App } from '@mrerp/core'
import {
  ApprovalsRoot, ArchiveView, ArchiveZipView, CategoriesView, CategoryDetailView, DelegationView, FileDownloadView, FilePreviewView, FormOptionsView,
  OfficialRequestAddQuote, OfficialRequestAdvance, OfficialRequestCancel, OfficialRequestDecide, OfficialRequestDetail, OfficialRequestList, OfficialRequestRemove,
  OfficialRequestRemoveQuote, OfficialRequestResubmit, PositionsView, RecurringListView, RecurringStopView, ReportTotalsView, ReportWeekFileView, ReportWeekView,
  ResourceTypeDetailView, ResourceTypesView,
} from './views.js'

export const PREFIX = '/api/v1/approvals/'

export function register(app: App): void {
  app.mount(PREFIX + 'form-options/', FormOptionsView)
  app.mount(PREFIX + 'files/<uuid:file_uuid>/download/', FileDownloadView)
  app.mount(PREFIX + 'files/<uuid:file_uuid>/preview/', FilePreviewView)
  app.mount(PREFIX + 'archive/', ArchiveView)
  app.mount(PREFIX + 'archive/zip/', ArchiveZipView)
  app.mount(PREFIX + 'settings/positions/', PositionsView)
  app.mount(PREFIX + 'settings/resource-types/', ResourceTypesView)
  app.mount(PREFIX + 'settings/resource-types/<uuid:type_uuid>/', ResourceTypeDetailView)
  app.mount(PREFIX + 'settings/delegation/', DelegationView)
  app.mount(PREFIX + 'settings/categories/', CategoriesView)
  app.mount(PREFIX + 'settings/categories/<uuid:category_uuid>/', CategoryDetailView)
  app.mount(PREFIX + 'recurring/', RecurringListView)
  app.mount(PREFIX + 'recurring/<uuid:recurring_uuid>/stop/', RecurringStopView)
  app.mount(PREFIX + 'report/totals/', ReportTotalsView)
  app.mount(PREFIX + 'report/week/', ReportWeekView)
  app.mount(PREFIX + 'report/week.xlsx', ReportWeekFileView)
  // *router.urls
  app.mount(PREFIX + 'requests/', OfficialRequestList)
  app.mount(PREFIX + 'requests/<pk>/', OfficialRequestDetail)
  app.mount(PREFIX + 'requests/<pk>/advance/', OfficialRequestAdvance)
  app.mount(PREFIX + 'requests/<pk>/cancel/', OfficialRequestCancel)
  app.mount(PREFIX + 'requests/<pk>/decide/', OfficialRequestDecide)
  app.mount(PREFIX + 'requests/<pk>/delete/', OfficialRequestRemove)
  app.mount(PREFIX + 'requests/<pk>/quotes/', OfficialRequestAddQuote)
  app.mount(PREFIX + 'requests/<pk>/quotes/<quote_uuid>/delete/', OfficialRequestRemoveQuote)
  app.mount(PREFIX + 'requests/<pk>/resubmit/', OfficialRequestResubmit)
  app.mount(PREFIX, ApprovalsRoot)
}
