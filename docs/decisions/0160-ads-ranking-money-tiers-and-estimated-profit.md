# ADR-0160: Bảng xếp hạng Ads hiện tiền theo mốc 100M; tab Doanh số − CPQC có số tạm tính

- Status: `Accepted`
- Date: `2026-12-16`
- Deciders: Người dùng, 16/12/2026: "ở doanh số thì không hiển thị số liệu trực tiếp mà là chia theo mốc, giả sử là 200M+, 250M+, 1B+, 1,2B+", "doanh số - cpqc hãy cập nhật dữ liệu luôn (kể cả chi phí cũng không hiển thị trực tiếp)"; chọn "Đều 100M".
- Related source of truth: [ADR-0135](0135-feed-scoreboard-top-sales-and-menu.md), [ADR-0136](0136-winter-effect-newest-newcomer-ranking-redesign.md), [ADR-0075](0075-mkt-viewer-sales-display.md)
- Related open decision: `Không có`
- Supersedes: số tiền chính xác ở Bảng xếp hạng Ads và Top doanh số.
- Superseded by: `Không có`
- Status rationale: Người dùng yêu cầu trực tiếp. Báo cáo chi phí, KPI và dữ liệu lưu giữ nguyên số thật.

## Decision

1. **Mốc 100M**:
   - Doanh số, CPQC và Doanh số − CPQC ở Bảng xếp hạng Ads hiện theo mốc làm tròn xuống 100 triệu: Dưới 100M, 100M+ … 900M+, 1B+, 1,1B+…
   - Khối Top doanh số ở Bảng tin cũng vậy.
   - Lợi nhuận âm hiện "Lỗ".
   - %CPQC vẫn hiện số (2 số lẻ).
2. **Chỉ mốc rời máy chủ**:
   - API `crm/rewards-leaderboard/` và ảnh chụp `rewards/ranking-snapshot/` (Ads) chỉ trả `sales_tier`, `ad_cost_tier`, `profit_tier`, `loss`, `has_sales`, không trả số chính xác.
   - Đồng bộ ERP và KPI vẫn đọc số thật bên trong máy chủ.
   - Thứ hạng vẫn xếp theo số thật. Người cùng mốc vẫn có hạng khác nhau.
3. **Doanh số − CPQC có số**:
   - Lợi nhuận và %CPQC tính từ tổng doanh số (90%, ADR-0075) và tổng chi phí khi có cả hai.
   - Trước đây khi ngày có chi phí và ngày có doanh số lệch nhau, hoặc chi phí hôm nay chưa chốt, hai cột này để trống. Nay vẫn có số, ghi "Tạm tính" (`complete=false`).
   - Mỗi tab xếp theo đúng chỉ số của tab (`sort=revenue|profit|ratio`).
   - Chi phí tổng bằng 0đ nghĩa là CRM chưa đọc được chi phí của Team đó (ngày 16/12/2026 có 15 người ở Trend Ads và Thái Lan). Người đó không có lợi nhuận và %CPQC, nên không xếp hạng ở hai tab này; vẫn xếp ở tab Doanh số.

## Consequences

- Hàm dùng chung `packages/core/src/extra/money-tier.ts`. CRM `rewards_leaderboard.ts`, ERP `rewards_domain/ranking_sync.ts`.
- Frontend: `AdsLeaderboard.tsx`, `ranking-utils.ts` (`tierLabel`), `feed/topSales.ts`, `FeedWorkspace.tsx`.
- Cache Top doanh số đổi khóa (`rewards-top:v3`), bản lưu trình duyệt đổi khóa (`v2`).
