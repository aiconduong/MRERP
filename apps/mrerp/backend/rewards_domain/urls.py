from .ranking_sync import RankingSnapshotView
from django.urls import include, path
from rest_framework.routers import DefaultRouter

from .views import LeaderboardView, MyStarBalanceView, MyStarHistoryView, RecognitionViewSet, RewardAudienceView, StarGrantView

from .redemption import GiftsView, GiftDetailView, RedemptionsView, RedemptionDecisionView, AllowancesView
from .kanban_ranking import TestLeaderboardView

router = DefaultRouter()
router.register("recognitions", RecognitionViewSet, basename="recognition")

urlpatterns = [
    path('ranking-snapshot/', RankingSnapshotView.as_view()),
    path('test-leaderboard/', TestLeaderboardView.as_view(), name='test-leaderboard'),
    path('gifts/', GiftsView.as_view()),
    path('gifts/<uuid:uuid>/', GiftDetailView.as_view()),
    path('redemptions/', RedemptionsView.as_view()),
    path('redemptions/<uuid:uuid>/decision/', RedemptionDecisionView.as_view()),
    path('allowances/', AllowancesView.as_view()),
    path("", include(router.urls)),
    path("audience-options/", RewardAudienceView.as_view(), name="reward-audience-options"),
    path("stars/grant/", StarGrantView.as_view(), name="star-grant"),
    path("stars/me/", MyStarBalanceView.as_view(), name="my-star-balance"),
    path("stars/history/", MyStarHistoryView.as_view(), name="my-star-history"),
    path("leaderboard/", LeaderboardView.as_view(), name="star-leaderboard"),
]
