// Port of rewards_domain/urls.py, included by config/urls.py at "api/v1/rewards/".
// DefaultRouter("recognitions", RecognitionViewSet) adds the list route and the API root at the include prefix.
// Not ported: the router's format-suffix variants (recognitions.json, …).
import type { App } from '@mrerp/core'
import { FundEntriesView, FundEntryEvidenceView } from './fund_ledger.js'
import { FundAdjustView, FundDetailView, FundOptionsView, FundPhotoView, FundTransferView, FundsView } from './funds.js'
import { LateFinesView } from './late_fines.js'
import { TestLeaderboardView } from './kanban_ranking.js'
import { RankingSnapshotView } from './ranking_sync.js'
import {
  AllowancesView, GiftDetailView, GiftsView, RedemptionBillView, RedemptionDecisionView, RedemptionFileView, RedemptionsView,
} from './redemption.js'
import {
  LeaderboardView, MyStarBalanceView, MyStarHistoryView, RecognitionViewSet, RewardAudienceView, RewardsRootView, StarGrantView,
} from './views.js'
import { GiftStreamView, StarGiftKindDetailView, StarGiftKindPictureView, StarGiftKindsView, WishView } from './star_show.js'
import { GiveAudienceView, WaitingGiftsView, GiveStarsView, StarSettingsView, WalletView, WalletsAdminView } from './wallets.js'

export const PREFIX = '/api/v1/rewards/'

export function register(app: App): void {
  app.mount(PREFIX + 'ranking-snapshot/', RankingSnapshotView)
  app.mount(PREFIX + 'test-leaderboard/', TestLeaderboardView)
  app.mount(PREFIX + 'gifts/', GiftsView)
  app.mount(PREFIX + 'gifts/<uuid:uuid>/', GiftDetailView)
  app.mount(PREFIX + 'redemptions/', RedemptionsView)
  app.mount(PREFIX + 'redemptions/<uuid:uuid>/decision/', RedemptionDecisionView)
  app.mount(PREFIX + 'redemptions/<uuid:uuid>/bill/', RedemptionBillView)
  app.mount(PREFIX + 'redemptions/<uuid:uuid>/file/', RedemptionFileView)
  // ADR-0151: two star wallets.
  app.mount(PREFIX + 'give/', GiveStarsView)
  app.mount(PREFIX + 'give-audience/', GiveAudienceView)
  // User 26/12/2026: gifts the company makes, the gift stream every screen shows, the gift a person saves stars for.
  app.mount(PREFIX + 'gift-kinds/', StarGiftKindsView)
  app.mount(PREFIX + 'gift-kinds/<uuid:uuid>/', StarGiftKindDetailView)
  app.mount(PREFIX + 'gift-kinds/<uuid:uuid>/picture/', StarGiftKindPictureView)
  app.mount(PREFIX + 'stream/', GiftStreamView)
  app.mount(PREFIX + 'wish/', WishView)
  app.mount(PREFIX + 'wallet/', WalletView)
  app.mount(PREFIX + 'wallets/', WalletsAdminView)
  app.mount(PREFIX + 'star-settings/', StarSettingsView)
  app.mount(PREFIX + 'allowances/', AllowancesView)
  // ADR-0169: funds (seen by BackOffice HR, accountants and Leader, plus the CEO). ADR-0202: only the director changes them.
  app.mount(PREFIX + 'funds/', FundsView('rewards'))
  app.mount(PREFIX + 'funds/options/', FundOptionsView('rewards'))
  app.mount(PREFIX + 'funds/transfer/', FundTransferView('rewards'))
  // ADR-0171: late fines of a month, added to Quỹ trà sữa on the 1st of the next month.
  app.mount(PREFIX + 'funds/late-fines/', LateFinesView)
  app.mount(PREFIX + 'funds/<uuid:uuid>/', FundDetailView('rewards'))
  app.mount(PREFIX + 'funds/<uuid:uuid>/adjust/', FundAdjustView('rewards'))
  app.mount(PREFIX + 'funds/<uuid:uuid>/entries/', FundEntriesView('rewards'))
  app.mount(PREFIX + 'funds/<uuid:uuid>/entries/<int:id>/evidence/', FundEntryEvidenceView('rewards'))
  app.mount(PREFIX + 'funds/<uuid:uuid>/photo/', FundPhotoView('rewards'))
  // include(router.urls)
  app.mount(PREFIX + 'recognitions/', RecognitionViewSet.list)
  app.mount(PREFIX, RewardsRootView)
  app.mount(PREFIX + 'audience-options/', RewardAudienceView)
  app.mount(PREFIX + 'stars/grant/', StarGrantView)
  app.mount(PREFIX + 'waiting-gifts/', WaitingGiftsView)
  app.mount(PREFIX + 'stars/me/', MyStarBalanceView)
  app.mount(PREFIX + 'stars/history/', MyStarHistoryView)
  app.mount(PREFIX + 'leaderboard/', LeaderboardView)
}
