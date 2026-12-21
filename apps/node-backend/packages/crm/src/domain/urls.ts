// Port of crm_config/urls.py + crm_domain/urls.py: the full CRM URL map, in the same order as urls.py.
// crm_domain/urls.py is included at "api/v1/crm/", so every path here carries that prefix. Fastify matches routes by
// specificity (static segments before parameters); urls.py has no case where an earlier parameter route shadows a later
// static one, so the order only documents urls.py. Not ported: "api/crm/schema/" (drf_spectacular), see TODO-PORT.md.
import type { App } from '@mrerp/core'
import type { CrmConfig } from '../platform/identity.js'
import { ReadinessView } from '../config/health.js'
import { WebcakeGapPullView, WebcakeRejectionLogView, WebcakeWorkspaceView } from './webcake_rejections.js'
import { SheetSourcesView, SheetSourceView } from './sheet_backfill.js'
import { SheetHealthView } from './sheet_health.js'
import { ReportTabsView, ReportTabView } from './report_tabs.js'
import { WebcakeHistoryView } from './webcake_history.js'
import { WebcakeTeamConfigurationView, WebcakePageAllocationView } from './webcake_teams.js'
import { WebcakeSyncResultView } from './webcake_sync.js'
import { WebcakeCreateConfigurationView } from './webcake_api_configurations.js'
import { SalesExchangeRateView } from './sales_fx.js'
import { GoogleConfigurationView, GoogleSourcesView, GoogleAccountsRefreshView, GooglePreviewView, GoogleMccsView, GoogleMccView } from './google_ads.js'
import { AdsCodeFixView, AdsCodeFixesView, GoogleAdsCodesView, GoogleAdsCodeView } from './google_ads_codes.js'
import { ShopeeAuthLinkView, ShopeeAuthorizeView, ShopeeConfigurationView, ShopeeShopOwnerView, ShopeeSourcesView } from './shopee_ads.js'
import { ShopeeReportView } from './shopee_report_view.js'
import { SalesTargetView } from './sales_target.js'
import { CampRulesView } from './camp_rules.js'
import { PersonTargetView } from './person_target.js'
import { RevenueTraceView } from './revenue_trace.js'
import { BlacklistView } from './webcake_blacklist.js'
import { WebcakeReviewView, WebcakeReviewDetailView, WebcakeVersionView } from './webcake_review.js'
import { WebcakeMappingView } from './webcake_mapping_views.js'
import { WebcakeTestReceiveView, WebcakeTestResultView, WebcakeTestReprocessView } from './webcake_test.js'
import { CompanyOrderPriceView, OrderPriceView, PreviewPriceView } from './combo_pricing.js'
import { RankingSyncView } from './ranking_sync.js'
import { CompanyReviewView, CompanyReviewDetailView } from './company_orders.js'
import { WebcakeReviewGroupsView, WebcakeReviewBatchView, WebcakeReviewHistoryView } from './webcake_review_groups.js'
import { SalesReconciliationView } from './sales_reconciliation.js'
import { ProductReportView, ProductSourcesView } from './product_report.js'
import { UnknownProductView, ProductAliasView } from './product_unknown.js'
import { ContextView, RecordsView, ImportsView, ImportDetailView, CommitView, ConfirmView, TemplateView, ExportView, SourceView, ReportsView } from './views.js'
import { PerformanceView, TargetView } from './performance.js'
import { WebcakeConnectionsView } from './webcake_dynamic.js'
import { CampaignSourceView } from './campaign_source.js'
import { WebcakeSetupView } from './webcake_setup.js'
import { WebcakeManageView, WebcakeManagePagesView, WebcakeCheckView, WebcakeConfigurationView } from './webcake_manage.js'
import { WebcakeLadiPageView } from './ladipage_report.js'
import { PosView } from './pos_views.js'
import { FacebookStatusView, FacebookTokenView, FacebookAccountsView, FacebookRefreshView, FacebookFetchesView, FacebookFetchView, FacebookRowsView } from './facebook.js'
import { ConnectionsView, ResetsView, ResetView, PublishView, CampaignReportView, ResetProgressView } from './campaigns.js'
import { PolicyView, PolicyCommitView, TraceView } from './cpqc.js'
import { ManualAdCostsView, ManualAdCostView } from './manual_ad_cost.js'
import { ManualAccountsView } from './manual_accounts.js'
import { ConnectionSearchView } from './connection_search.js'
import { EmployeeRefreshView } from './employee_cpqc.js'
import { CollectionsView, CollectionActionView } from './campaign_collection.js'
import { ScheduleView, ScheduleRunView } from './campaign_schedule.js'
import { ReportFreshnessView, WebcakeFreshnessView } from './report_freshness.js'
import { ApiQuotaView } from './api_quota.js'
import { FacebookConfigurationView } from './facebook_configuration.js'
import { CostDetailsView } from './campaign_costs.js'
import { RewardsLeaderboardView } from './rewards_leaderboard.js'

/** crm_domain/urls.py urlpatterns under api/v1/crm/. */
export function crm_domain_urls(app: App): void {
  app.mount('/api/v1/crm/webcake/manage/reconciliation/', SalesReconciliationView)
  app.mount('/api/v1/crm/webcake/manage/history/', WebcakeHistoryView)
  app.mount('/api/v1/crm/webcake/manage/team-configuration/', WebcakeTeamConfigurationView)
  app.mount('/api/v1/crm/webcake/manage/allocate/', WebcakePageAllocationView)
  app.mount('/api/v1/crm/reports/products/', ProductReportView)
  app.mount('/api/v1/crm/reports/products/sources/', ProductSourcesView)
  app.mount('/api/v1/crm/reports/products/unknown/', UnknownProductView)
  app.mount('/api/v1/crm/reports/products/aliases/', ProductAliasView)
  app.mount('/api/v1/crm/reports/sales-fx/', SalesExchangeRateView)
  app.mount('/api/v1/crm/google/configuration/', GoogleConfigurationView)
  app.mount('/api/v1/crm/google/sources/', GoogleSourcesView)
  app.mount('/api/v1/crm/google/accounts/refresh/', GoogleAccountsRefreshView)
  app.mount('/api/v1/crm/google/preview/', GooglePreviewView)
  app.mount('/api/v1/crm/google/mccs/', GoogleMccsView)
  app.mount('/api/v1/crm/google/mccs/<uuid:uuid>/', GoogleMccView)
  app.mount('/api/v1/crm/google/ads-codes/', GoogleAdsCodesView)
  app.mount('/api/v1/crm/google/ads-codes/<uuid:uuid>/', GoogleAdsCodeView)
  app.mount('/api/v1/crm/google/ads-codes/fixes/', AdsCodeFixesView) // ADR-0118
  app.mount('/api/v1/crm/report-tabs/', ReportTabsView) // ADR-0122
  app.mount('/api/v1/crm/report-tabs/<uuid:uuid>/', ReportTabView)
  app.mount('/api/v1/crm/google/ads-codes/fixes/<uuid:uuid>/', AdsCodeFixView)
  app.mount('/api/v1/crm/shopee/configuration/', ShopeeConfigurationView) // ADR-0149
  app.mount('/api/v1/crm/shopee/auth-link/', ShopeeAuthLinkView)
  app.mount('/api/v1/crm/shopee/authorize/', ShopeeAuthorizeView)
  app.mount('/api/v1/crm/shopee/shops/<uuid:uuid>/owner/', ShopeeShopOwnerView)
  app.mount('/api/v1/crm/shopee/sources/', ShopeeSourcesView)
  app.mount('/api/v1/crm/shopee/report/', ShopeeReportView)
  app.mount('/api/v1/crm/reports/sales-target/', SalesTargetView)
  app.mount('/api/v1/crm/reports/person-targets/', PersonTargetView) // User 16/12/2026: Mục tiêu tuần / tháng
  app.mount('/api/v1/crm/webcake/connections/', WebcakeConnectionsView)
  app.mount('/api/v1/crm/webcake/setup/', WebcakeSetupView)
  app.mount('/api/v1/crm/webcake/manage/rejections/', WebcakeRejectionLogView)
  app.mount('/api/v1/crm/webcake/manage/rejections/pull/', WebcakeGapPullView)
  app.mount('/api/v1/crm/webcake/manage/workspaces/', WebcakeWorkspaceView)
  app.mount('/api/v1/crm/webcake/manage/sheets/', SheetSourcesView) // ADR-0119
  app.mount('/api/v1/crm/webcake/manage/sheets/health/', SheetHealthView) // ADR-0126
  app.mount('/api/v1/crm/webcake/manage/sheets/<uuid:uuid>/', SheetSourceView)
  app.mount('/api/v1/crm/webcake/manage/ladipage/', WebcakeLadiPageView) // ADR-0109
  app.mount('/api/v1/crm/webcake/manage/pos/', PosView) // ADR-0111
  app.mount('/api/v1/crm/webcake/manage/', WebcakeManageView)
  app.mount('/api/v1/crm/webcake/manage/pages/', WebcakeManagePagesView)
  app.mount('/api/v1/crm/webcake/manage/check/', WebcakeCheckView)
  app.mount('/api/v1/crm/webcake/manage/configuration/', WebcakeConfigurationView)
  app.mount('/api/v1/crm/webcake/manage/configurations/', WebcakeCreateConfigurationView)
  app.mount('/api/v1/crm/reports/revenue-trace/', RevenueTraceView)
  app.mount('/api/v1/crm/webcake/blacklist/', BlacklistView)
  app.mount('/api/v1/crm/webcake/review/', WebcakeReviewView)
  app.mount('/api/v1/crm/webcake/review/groups/', WebcakeReviewGroupsView)
  app.mount('/api/v1/crm/webcake/review/batch/', WebcakeReviewBatchView)
  app.mount('/api/v1/crm/webcake/review/history/', WebcakeReviewHistoryView)
  app.mount('/api/v1/crm/webcake/connections/<uuid:uuid>/mapping/', WebcakeMappingView)
  app.mount('/api/v1/crm/webcake/version/', WebcakeVersionView)
  app.mount('/api/v1/crm/webcake/review/<uuid:uuid>/', WebcakeReviewDetailView)
  app.mount('/api/v1/crm/webcake-sync/result/', WebcakeSyncResultView)
  app.mount('/api/v1/crm/webcake-test/receive/', WebcakeTestReceiveView)
  app.mount('/api/v1/crm/webcake-test/result/', WebcakeTestResultView)
  app.mount('/api/v1/crm/webcake-test/receipts/<uuid:uuid>/reprocess/', WebcakeTestReprocessView)
  app.mount('/api/v1/crm/reports/freshness/', ReportFreshnessView)
  app.mount('/api/v1/crm/reports/api-quota/', ApiQuotaView) // ADR-0144
  app.mount('/api/v1/crm/reports/webcake-version/', WebcakeFreshnessView)
  app.mount('/api/v1/crm/company-orders/<uuid:uuid>/price/', CompanyOrderPriceView) // OrderPriceView with {"source": True}
  app.mount('/api/v1/crm/orders/<uuid:uuid>/price/', OrderPriceView)
  app.mount('/api/v1/crm/imports/<uuid:uuid>/rows/<int:row_number>/price/', PreviewPriceView)
  app.mount('/api/v1/crm/company-orders/review/', CompanyReviewView)
  app.mount('/api/v1/crm/company-orders/review/<uuid:uuid>/', CompanyReviewDetailView)
  app.mount('/api/v1/crm/campaigns/schedule/', ScheduleView)
  app.mount('/api/v1/crm/campaigns/schedule/run/', ScheduleRunView)
  app.mount('/api/v1/crm/ranking-sync/', RankingSyncView)
  app.mount('/api/v1/crm/rewards-leaderboard/', RewardsLeaderboardView)
  app.mount('/api/v1/crm/campaigns/cost-details/', CostDetailsView)
  app.mount('/api/v1/crm/facebook/configuration/', FacebookConfigurationView)
  app.mount('/api/v1/crm/campaigns/collections/', CollectionsView)
  app.mount('/api/v1/crm/campaigns/collections/<uuid:uuid>/action/', CollectionActionView)
  app.mount('/api/v1/crm/cpqc/policies/', PolicyView)
  app.mount('/api/v1/crm/cpqc/policies/<uuid:uuid>/commit/', PolicyCommitView)
  app.mount('/api/v1/crm/cpqc/trace/', TraceView)
  app.mount('/api/v1/crm/ads/manual-costs/', ManualAdCostsView)
  app.mount('/api/v1/crm/ads/manual-costs/<uuid:uuid>/', ManualAdCostView)
  app.mount('/api/v1/crm/cpqc/refresh/', EmployeeRefreshView)
  app.mount('/api/v1/crm/campaigns/connections/', ConnectionsView)
  app.mount('/api/v1/crm/campaigns/name-rules/', CampRulesView) // ADR-0167
  app.mount('/api/v1/crm/campaigns/source/', CampaignSourceView)
  app.mount('/api/v1/crm/campaigns/source/accounts/', ManualAccountsView)
  app.mount('/api/v1/crm/connections/search/', ConnectionSearchView)
  app.mount('/api/v1/crm/campaigns/resets/', ResetsView)
  app.mount('/api/v1/crm/campaigns/reset-progress/', ResetProgressView)
  app.mount('/api/v1/crm/campaigns/resets/<uuid:uuid>/', ResetView)
  app.mount('/api/v1/crm/campaigns/resets/<uuid:uuid>/publish/', PublishView)
  app.mount('/api/v1/crm/campaigns/report/', CampaignReportView)
  app.mount('/api/v1/crm/facebook/status/', FacebookStatusView)
  app.mount('/api/v1/crm/facebook/token/', FacebookTokenView)
  app.mount('/api/v1/crm/facebook/accounts/', FacebookAccountsView)
  app.mount('/api/v1/crm/facebook/accounts/refresh/', FacebookRefreshView)
  app.mount('/api/v1/crm/facebook/fetches/', FacebookFetchesView)
  app.mount('/api/v1/crm/facebook/fetches/<uuid:uuid>/', FacebookFetchView)
  app.mount('/api/v1/crm/facebook/fetches/<uuid:uuid>/rows/', FacebookRowsView)
  app.mount('/api/v1/crm/context/', ContextView)
  app.mount('/api/v1/crm/reports/', ReportsView)
  app.mount('/api/v1/crm/performance/', PerformanceView)
  app.mount('/api/v1/crm/performance/<uuid:uuid>/', PerformanceView)
  app.mount('/api/v1/crm/targets/', TargetView)
  app.mount('/api/v1/crm/imports/', ImportsView)
  app.mount('/api/v1/crm/imports/<uuid:uuid>/', ImportDetailView)
  app.mount('/api/v1/crm/imports/<uuid:uuid>/commit/', CommitView)
  app.mount('/api/v1/crm/imports/<uuid:uuid>/source/', SourceView)
  app.mount('/api/v1/crm/templates/<str:kind>/', TemplateView)
  app.mount('/api/v1/crm/exports/<str:kind>/', ExportView)
  app.mount('/api/v1/crm/settlements/<uuid:uuid>/confirm/', ConfirmView)
  app.mount('/api/v1/crm/<str:kind>/', RecordsView)
  app.mount('/api/v1/crm/<str:kind>/<uuid:uuid>/', RecordsView)
}

/** crm_config/urls.py urlpatterns: healthz/ (health.readiness), api/v1/crm/ (crm_domain.urls), api/crm/schema/ (not ported). */
export function register(app: App, _config?: CrmConfig): void {
  app.mount('/healthz/', ReadinessView)
  crm_domain_urls(app)
  // api/crm/schema/ (SpectacularAPIView): drf_spectacular OpenAPI schema, not ported.
}
