# ADR-0096: Tự đọc chi phí Google Ads và tính vào khối GG

- Status: `Accepted`
- Date: `2026-11-19`
- Deciders: Người dùng chốt ngày 19/11/2026:
  - "Lên kế hoạch GĐ2", rồi duyệt kế hoạch;
  - tỷ giá nhập như Facebook, theo từng tài khoản trong Cài đặt CPQC;
  - đọc cùng 13 khung giờ với Facebook;
  - **chỉ khối GG trước**: tổng Team, Tổng hợp MKT và Bảng xếp hạng vẫn chỉ tính Facebook.
- Related source of truth: [CRM contract](../architecture/crm-contract.md), [ADR-0091](0091-google-ads-reader-per-team-mcc.md), [ADR-0094](0094-ads-units-by-platform.md)
- Related open decision: [OD-29](open-decisions.md). Phần Google Ads đã có ADR-0091 và ADR này; TikTok và Shopee vẫn Chưa quyết định.
- Supersedes: `Không có`
- Superseded by: `Không có`
- Status rationale: Người dùng duyệt kế hoạch giai đoạn 2 ngày 19/11/2026.

## Bối cảnh

ADR-0091 giai đoạn 1 cho Team lưu khóa MCC + JSON và bấm "Đọc thử". Chi phí Google chưa vào báo cáo; khối GG (ADR-0094) luôn trống.

Đã kiểm trên VPS ngày 19/11 (chỉ đọc):
- Team có khóa đọc được 2 tài khoản Google Ads, chạy **USD**, múi giờ Asia/Manila.
- Tên campaign có dạng `DONGNT - VIT - ANTI-RUST PAINT IMPORTED FROM GERMANY - 18/11 - VD1`:
  - bắt đầu bằng mã nhân sự, giống quy ước Facebook;
  - có khoảng trắng quanh dấu gạch;
  - tên sản phẩm có thể chứa "-".

## Quyết định

### Đọc theo lịch
- Service riêng `google-sync-worker` chạy `manage.py google_sync --loop` (kiểm mỗi 60 giây) trên image CRM, theo mẫu `webcake-history-worker` (`compose.google-sync.yaml`). `crm-worker` của Facebook không đổi, nên lỗi Google không chặn Facebook.
- Lịch đọc là 13 khung giờ Việt Nam của Facebook (`selective_sync.SLOTS`). Mỗi tài khoản đọc **một lần mỗi khung**; ràng buộc duy nhất `(account, slot)` chặn đọc trùng.
- Khoảng đọc:
  - Mặc định là hôm nay theo múi giờ tài khoản.
  - Khung 03:00 và 20:00 đọc lại **3 ngày gần nhất**, vì Google điều chỉnh chi phí trễ (hoàn tiền click không hợp lệ).
  - Không vượt ngày UTC hiện tại, vì bộ đọc từ chối ngày tương lai theo UTC. Không ra ngoài tháng hiện tại.
- Mỗi lượt ghi một `GoogleAdsSync` (ok | error, số lượt gọi, số dòng). Ước tính khoảng 120–200 lượt gọi/ngày cho 2 tài khoản, dưới hạn Explorer 2.880.
- Lượt đọc lỗi **không xóa dòng nào**. Lượt thành công thay các ngày của tài khoản trong khoảng đọc. Nút "Đọc thử" cũng ghi `GoogleAdsSync` (kind `preview`).

### Tính CPQC khối GG
- Khi báo cáo CPQC chọn khối GG, `cpqc._report_cpqc` đọc `google_cost.converted` thay cho `CampaignDay`, cùng định dạng kết quả.
- **Gán nhân sự** bằng mã đầu tên campaign, cùng quy tắc Facebook (`campaigns.recognizable` cùng mã cũ từ `source_references`). Việc gán làm lúc dựng báo cáo. Không xác định được đúng một người thì đưa vào "Chưa phân bổ".
- **Lọc:** `vit_only` giữ campaign `CODE - VIT - …`; `selected` hiện chỉ liệt kê campaign Facebook, nên chi phí Google chưa tính và báo cáo ghi rõ điều đó.
- **Tỷ giá (sửa 20/11/2026, kế hoạch người dùng duyệt):** 63/64 tài khoản Google của Trend tính tiền bằng USD, nên nhân ô PhP/VND làm số thấp khoảng 66 lần. Góc trái bảng Tổng hợp MKT của khối GG có thêm ô **USD/VND** (`SalesExchangeRate.usd_rate`, migration 0050), xếp dưới ô PhP/VND.
  - Tài khoản USD nhân ô USD/VND; tài khoản VND không nhân; tài khoản PHP nhân ô PhP/VND. Loại tiền khác không tính và báo cáo ghi lý do.
  - Ô PhP/VND chỉ đổi doanh số.
  - Ô USD/VND riêng cho khối GG của từng Team, không liên quan khối FB hay Team khác. Tháng chưa đặt dùng số tháng gần nhất trước đó; chưa từng đặt dùng mặc định 26.250.
  - Bấm Áp dụng là có hiệu lực ngay cho cả tháng. Quyền như ô PhP/VND (Admin mọi lúc; CEO, Kế toán ngày 5).
  - Sheet kế toán dùng tỷ giá theo từng tài khoản/agency (26.250–26.815). Một ô cho cả khối lệch dưới 1%. Tỷ giá riêng từng tài khoản làm sau nếu người dùng cần.
- **Chế độ lọc:** theo quy tắc CPQC của chính Team; Team chưa có quy tắc thì mặc định chỉ tính VIT (giống Sheet kế toán).
- **Thiếu không thành 0:** ngày chưa có lượt đọc `ok` thì ô chi phí trống và báo cáo kèm lý do.
- **Sản phẩm** lấy từ phần thứ ba khi tách theo `" - "`, sau đó mới thử quy tắc Facebook. Nhờ vậy "ANTI-RUST …" không bị cắt.

### Mã Ads (cập nhật 20/11/2026)
- Tên campaign Google bắt đầu bằng mã Ads (TULT, THUONGPH, DONGNT…), không phải mã ERP. EDU gán được nhờ mã cũ trong lịch sử nhận diện; Trend không có lịch sử đó.
- Bảng `AdsCodeAlias` (migration 0050) ghi mã Ads → nhân sự ERP của Team. ~~Mỗi mã chỉ thuộc một người trong toàn hệ thống.~~ **Cập nhật được duyệt 26/11/2026** (người dùng: "Đồng ý, làm đi"): mỗi Team có bảng mã riêng (migration 0056_ads_code_per_team). Trong một Team, mỗi mã thuộc một người; Team khác được dùng cùng mã cho người của mình. Mã Ads của Team khác không còn loại campaign khỏi Team này; chỉ mã ERP (MRE…) của người Team khác mới loại.
- CEO hoặc Leader của Team gắn và gỡ mã ở Cấu hình kết nối → Google Ads (API `google/ads-codes/`, `google/ads-codes/<id>/`), có ghi Audit. Nhân sự Ads chỉ xem.
- Màn hình gợi ý các mã đang "Chưa nhận diện" trong tháng.
- Mã thuộc người Team khác: campaign bị loại khỏi khối GG của Team này. Mã chưa ai có: hiện "Chưa nhận diện · MÃ". Người đã nghỉ, không có hồ sơ ERP (ví dụ KHANHDN) vẫn hiện như vậy; tiền vẫn nằm trong Tổng hợp MKT.
- Chỉ dùng cho khối GG; FB và EDU không đổi.

### Đọc bù đầu tháng (cập nhật 20/11/2026)
- Tài khoản chưa có lượt đọc `ok` phủ ngày 1 của tháng (ví dụ tài khoản của MCC mới thêm) được đọc từ ngày 1 tới hôm nay ở khung kế tiếp. Các khung sau đó đọc như cũ.
- `manage.py google_sync --since YYYY-MM-DD` đọc bù một lần mọi tài khoản đang dùng (`GoogleAdsSync.kind='backfill'`).

### Phạm vi
- Chỉ bảng CPQC và bảng chi tiết chi phí của **khối GG**.
- Không chọn khối, hoặc chọn khối FB, thì kết quả giữ nguyên như trước (chỉ Facebook). Tổng hợp MKT, Tổng hợp sản phẩm và Bảng xếp hạng không đổi.
- Danh sách campaign và màn Campaign vẫn chỉ đọc bảng Facebook.
- Cache báo cáo và `reports/freshness` thêm vân tay `GoogleAdsSync`, để báo cáo tự làm mới sau mỗi lượt đọc.

### Nhiều MCC cho một Team (cập nhật 20/11/2026)
Người dùng chọn Hướng A (qua T1, mockup "A · Nhiều MCC cho một Team"): mỗi Team giữ **một** khóa JSON và gắn **nhiều MCC**.
- Bộ đọc nhận tham số `mcc` ở `status|accounts|costs` (không có thì dùng MCC lưu kèm khóa). Google chỉ cho service account đọc MCC đã thêm email của nó, nên bộ đọc không cần lưu danh sách MCC.
- CRM giữ danh sách trong bảng `GoogleAdsMcc` (migration 0048; MCC cũ của mỗi Team tự thành thẻ đầu tiên). `mcc_id` là duy nhất toàn hệ thống: một MCC không gắn được cho 2 Team.
- Thêm MCC (`POST google/mccs/`) chỉ được khi bộ đọc thấy khóa có vai trò READ_ONLY trên MCC đó. `POST google/mccs/<id>/` kiểm lại; `DELETE` gỡ MCC (giữ chi phí đã đọc, ngừng đọc mới). Cập nhật 02/12/2026 theo [ADR-0124](0124-several-facebook-tokens-per-team.md): gỡ được cả MCC cuối; khóa vẫn giữ, Team không đọc tài khoản nào cho đến khi thêm MCC.
- `GoogleAdsAccount.mcc` là MCC dùng để đọc tài khoản. Tài khoản nằm ở 2 MCC vẫn là 1 dòng, chi phí không cộng trùng. Đồng bộ tài khoản theo từng MCC.
- Đổi khóa giữ danh sách MCC và kiểm lại từng MCC bằng khóa mới.

## Hệ quả

- `google-sync-worker` chạy bằng uid 1001, chỉ ở mạng `crm-data` và `reader-private`, có chứng chỉ client tới `google-ads-reader` (`/run/google-reader-client`) và không giữ khóa Google. Thư mục code trong image phải đọc được với uid 1001.
- Cộng Google vào tổng Team và xếp hạng là một quyết định sau, khi người dùng đã đối chiếu số liệu khối GG.

## Không làm

- Không gửi khóa hay chi phí Google qua frontend ngoài bảng báo cáo hiện có.
- Không đọc TikTok hay Shopee.
- Không tự đoán tỷ giá.
