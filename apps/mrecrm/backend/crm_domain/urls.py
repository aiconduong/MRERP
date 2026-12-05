from .webcake_rejections import WebcakeGapPullView, WebcakeRejectionLogView, WebcakeWorkspaceView
from .sheet_backfill import SheetSourcesView, SheetSourceView
from .sheet_health import SheetHealthView
from .report_tabs import ReportTabsView, ReportTabView
from .webcake_history import WebcakeHistoryView
from .webcake_teams import WebcakeTeamConfigurationView, WebcakePageAllocationView
from .webcake_sync import WebcakeSyncResultView
from .webcake_api_configurations import WebcakeCreateConfigurationView
from .sales_fx import SalesExchangeRateView
from .google_ads import GoogleConfigurationView, GoogleSourcesView, GoogleAccountsRefreshView, GooglePreviewView, GoogleMccsView, GoogleMccView
from .google_ads_codes import AdsCodeFixView, AdsCodeFixesView, GoogleAdsCodesView, GoogleAdsCodeView
from .sales_target import SalesTargetView
from .revenue_trace import RevenueTraceView
from .webcake_blacklist import BlacklistView
from .webcake_review import WebcakeReviewView, WebcakeReviewDetailView, WebcakeVersionView
from .webcake_mapping_views import WebcakeMappingView
from .webcake_test import WebcakeTestReceiveView, WebcakeTestResultView, WebcakeTestReprocessView
from .combo_pricing import OrderPriceView, PreviewPriceView
from .ranking_sync import RankingSyncView
from .company_orders import CompanyReviewView, CompanyReviewDetailView
from django.urls import path
from .webcake_review_groups import WebcakeReviewGroupsView, WebcakeReviewBatchView, WebcakeReviewHistoryView
from .sales_reconciliation import SalesReconciliationView
from .product_report import ProductReportView, ProductSourcesView
from .product_unknown import UnknownProductView, ProductAliasView
from .views import ContextView, RecordsView, ImportsView, ImportDetailView, CommitView, ConfirmView, TemplateView, ExportView, SourceView, ReportsView
from .performance import PerformanceView, TargetView
from .webcake_dynamic import WebcakeConnectionsView
from .campaign_source import CampaignSourceView
from .webcake_setup import WebcakeSetupView
from .webcake_manage import WebcakeManageView, WebcakeManagePagesView, WebcakeCheckView, WebcakeConfigurationView
from .ladipage_report import WebcakeLadiPageView
from .staff_pages import StaffPagesView
from .pos_views import PosView
from .facebook import FacebookStatusView, FacebookTokenView, FacebookAccountsView, FacebookRefreshView, FacebookFetchesView, FacebookFetchView, FacebookRowsView
from .campaigns import ConnectionsView, ResetsView, ResetView, PublishView, CampaignReportView, ResetProgressView

from .cpqc import PolicyView, PolicyCommitView, TraceView
from .manual_ad_cost import ManualAdCostsView, ManualAdCostView
from .manual_accounts import ManualAccountsView
from .connection_search import ConnectionSearchView
from .employee_cpqc import EmployeeRefreshView
from .campaign_collection import CollectionsView, CollectionActionView
from .campaign_schedule import ScheduleView, ScheduleRunView
from .report_freshness import ReportFreshnessView, WebcakeFreshnessView
from .facebook_configuration import FacebookConfigurationView
from .campaign_costs import CostDetailsView
from .rewards_leaderboard import RewardsLeaderboardView

urlpatterns = [
    path('webcake/manage/reconciliation/', SalesReconciliationView.as_view()),
    path("webcake/manage/history/", WebcakeHistoryView.as_view()),
    path("webcake/manage/team-configuration/", WebcakeTeamConfigurationView.as_view()),
    path("webcake/manage/allocate/", WebcakePageAllocationView.as_view()),
    path('reports/products/', ProductReportView.as_view()),
    path('reports/products/sources/', ProductSourcesView.as_view()),
    path('reports/products/unknown/', UnknownProductView.as_view()),
    path('reports/products/aliases/', ProductAliasView.as_view()),
    path("reports/sales-fx/", SalesExchangeRateView.as_view()),
    path("google/configuration/", GoogleConfigurationView.as_view()),
    path("google/sources/", GoogleSourcesView.as_view()),
    path("google/accounts/refresh/", GoogleAccountsRefreshView.as_view()),
    path("google/preview/", GooglePreviewView.as_view()),
    path("google/mccs/", GoogleMccsView.as_view()),
    path("google/mccs/<uuid:uuid>/", GoogleMccView.as_view()),
    path("google/ads-codes/", GoogleAdsCodesView.as_view()),
    path("google/ads-codes/<uuid:uuid>/", GoogleAdsCodeView.as_view()),
    path("google/ads-codes/fixes/", AdsCodeFixesView.as_view()),  # ADR-0118
    path("report-tabs/", ReportTabsView.as_view()),  # ADR-0122
    path("report-tabs/<uuid:uuid>/", ReportTabView.as_view()),
    path("google/ads-codes/fixes/<uuid:uuid>/", AdsCodeFixView.as_view()),
    path("reports/sales-target/", SalesTargetView.as_view()),
    path("webcake/connections/", WebcakeConnectionsView.as_view()),
    path("webcake/setup/", WebcakeSetupView.as_view()),
    path("webcake/manage/rejections/", WebcakeRejectionLogView.as_view()),
    path("webcake/manage/rejections/pull/", WebcakeGapPullView.as_view()),
    path("webcake/manage/workspaces/", WebcakeWorkspaceView.as_view()),
    path("webcake/manage/sheets/", SheetSourcesView.as_view()),  # ADR-0119
    path("webcake/manage/sheets/health/", SheetHealthView.as_view()),  # ADR-0126
    path("webcake/manage/sheets/<uuid:uuid>/", SheetSourceView.as_view()),
    path("webcake/manage/ladipage/", WebcakeLadiPageView.as_view()),  # ADR-0109
    path("webcake/manage/staff-pages/", StaffPagesView.as_view()),  # ADR-0139
    path("webcake/manage/pos/", PosView.as_view()),  # ADR-0111
    path("webcake/manage/", WebcakeManageView.as_view()),
    path("webcake/manage/pages/", WebcakeManagePagesView.as_view()),
    path("webcake/manage/check/", WebcakeCheckView.as_view()),
    path("webcake/manage/configuration/", WebcakeConfigurationView.as_view()),
    path("webcake/manage/configurations/", WebcakeCreateConfigurationView.as_view()),
    path("reports/revenue-trace/", RevenueTraceView.as_view()),
    path("webcake/blacklist/", BlacklistView.as_view()),
    path("webcake/review/", WebcakeReviewView.as_view()),
    path("webcake/review/groups/", WebcakeReviewGroupsView.as_view()),
    path("webcake/review/batch/", WebcakeReviewBatchView.as_view()),
    path("webcake/review/history/", WebcakeReviewHistoryView.as_view()),
    path("webcake/connections/<uuid:uuid>/mapping/", WebcakeMappingView.as_view()),
    path("webcake/version/", WebcakeVersionView.as_view()),
    path("webcake/review/<uuid:uuid>/", WebcakeReviewDetailView.as_view()),
    path("webcake-sync/result/", WebcakeSyncResultView.as_view()),
    path("webcake-test/receive/", WebcakeTestReceiveView.as_view()),
    path("webcake-test/result/", WebcakeTestResultView.as_view()),
    path("webcake-test/receipts/<uuid:uuid>/reprocess/", WebcakeTestReprocessView.as_view()),
    path("reports/freshness/", ReportFreshnessView.as_view()),
    path("reports/webcake-version/", WebcakeFreshnessView.as_view()),
    path("company-orders/<uuid:uuid>/price/", OrderPriceView.as_view(), {"source": True}),
    path("orders/<uuid:uuid>/price/", OrderPriceView.as_view()),
    path("imports/<uuid:uuid>/rows/<int:row_number>/price/", PreviewPriceView.as_view()),
    path('company-orders/review/', CompanyReviewView.as_view()),
    path('company-orders/review/<uuid:uuid>/', CompanyReviewDetailView.as_view()),
    path('campaigns/schedule/', ScheduleView.as_view()),
    path('campaigns/schedule/run/', ScheduleRunView.as_view()),
    path('ranking-sync/', RankingSyncView.as_view()),
    path('rewards-leaderboard/', RewardsLeaderboardView.as_view()),
    path('campaigns/cost-details/', CostDetailsView.as_view()),
    path('facebook/configuration/', FacebookConfigurationView.as_view()),
    path('campaigns/collections/', CollectionsView.as_view()),
    path('campaigns/collections/<uuid:uuid>/action/', CollectionActionView.as_view()),
    path("cpqc/policies/", PolicyView.as_view()),
    path("cpqc/policies/<uuid:uuid>/commit/", PolicyCommitView.as_view()),
    path("cpqc/trace/", TraceView.as_view()),
    path("ads/manual-costs/", ManualAdCostsView.as_view()),
    path("ads/manual-costs/<uuid:uuid>/", ManualAdCostView.as_view()),
    path("cpqc/refresh/", EmployeeRefreshView.as_view()),
    path("campaigns/connections/", ConnectionsView.as_view()),
    path("campaigns/source/", CampaignSourceView.as_view()),
    path("campaigns/source/accounts/", ManualAccountsView.as_view()),
    path("connections/search/", ConnectionSearchView.as_view()),
    path("campaigns/resets/", ResetsView.as_view()),
    path("campaigns/reset-progress/", ResetProgressView.as_view()),
    path("campaigns/resets/<uuid:uuid>/", ResetView.as_view()),
    path("campaigns/resets/<uuid:uuid>/publish/", PublishView.as_view()),
    path("campaigns/report/", CampaignReportView.as_view()),
    path("facebook/status/", FacebookStatusView.as_view()),
    path("facebook/token/", FacebookTokenView.as_view()),
    path("facebook/accounts/", FacebookAccountsView.as_view()),
    path("facebook/accounts/refresh/", FacebookRefreshView.as_view()),
    path("facebook/fetches/", FacebookFetchesView.as_view()),
    path("facebook/fetches/<uuid:uuid>/", FacebookFetchView.as_view()),
    path("facebook/fetches/<uuid:uuid>/rows/", FacebookRowsView.as_view()),
    path("context/", ContextView.as_view()),
    path("reports/", ReportsView.as_view()),
    path("performance/", PerformanceView.as_view()),
    path("performance/<uuid:uuid>/", PerformanceView.as_view()),
    path("targets/", TargetView.as_view()),
    path("imports/", ImportsView.as_view()),
    path("imports/<uuid:uuid>/", ImportDetailView.as_view()),
    path("imports/<uuid:uuid>/commit/", CommitView.as_view()),
    path("imports/<uuid:uuid>/source/", SourceView.as_view()),
    path("templates/<str:kind>/", TemplateView.as_view()),
    path("exports/<str:kind>/", ExportView.as_view()),
    path("settlements/<uuid:uuid>/confirm/", ConfirmView.as_view()),
    path("<str:kind>/", RecordsView.as_view()),
    path("<str:kind>/<uuid:uuid>/", RecordsView.as_view()),
]
