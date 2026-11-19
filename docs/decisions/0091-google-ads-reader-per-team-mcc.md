# ADR-0091: Đọc Google Ads qua MCC của từng Team, bắt đầu bằng màn xem thử

- Status: `Accepted`
- Date: `2026-11-18`
- Deciders: Người dùng chốt ngày 18/11/2026:
  - "giờ triển khai với google ads thật";
  - mỗi Team một MCC;
  - chưa chắc campaign Google đặt tên theo quy tắc Facebook;
  - phần bảng CPQC/doanh số tách Facebook/Google do session khác làm.
- Related source of truth: [Facebook reader contract](../architecture/facebook-reader-contract.md), [CRM contract](../architecture/crm-contract.md), [khảo sát API quảng cáo](../architecture/ads-platforms-api-research.md)
- Related open decision: [OD-29](open-decisions.md). ADR này giải quyết phần Google Ads của OD-29. TikTok và Shopee vẫn Chưa quyết định.
- Supersedes: `Không có`
- Superseded by: `Không có`
- Status rationale: Người dùng duyệt ngày 18/11/2026 ("Duyệt, bắt đầu"). Giai đoạn 1 (xem thử) được hiện thực; giai đoạn 2 (đọc theo lịch, tính vào khối GG) là [ADR-0096](0096-google-ads-cost-sync.md).

## Bối cảnh

Màn Cấu hình kết nối ([ADR-0090](0090-connection-settings-redesign.md)) đang để ô Google Ads ở trạng thái "Sắp có".

**Hiện trạng phía Google** (tài liệu chính thức, đọc ngày 18/11/2026):
- Google Ads API đọc chi phí bằng GAQL qua `googleAds:search`.
- Developer token đã bị bỏ từ 09/09/2026. Quyền truy cập gắn với Google Cloud project, mức Explorer trở lên mới đọc được tài khoản thật.
- Service account được thêm thẳng vào tài khoản Google Ads bằng email. Khi đi qua MCC thì gửi header `login-customer-id`.

**Khác Facebook ở hai điểm:**
- Google không có quyền chỉ đọc ở mức khóa: scope duy nhất là `adwords`.
- Credential gồm hai phần: file khóa JSON chứng minh danh tính, còn MCC cấp quyền xem.

## Quyết định đề xuất

### 1. Credential

**Mỗi Team một nguồn Google:** mã MCC 10 số và file khóa JSON của một service account.
- Leader của Team và CEO thêm, đổi, xóa, quay lại khóa trước. Admin (superuser) cũng làm được vì có quyền CEO trong CRM.
- Quyền xem giống [ADR-0090](0090-connection-settings-redesign.md): Nhân sự chỉ xem; Kế toán và BackOffice không vào.

**Không dùng OAuth của tài khoản Google cá nhân.** Lý do: khóa gắn với một người sẽ hỏng khi người đó đổi mật khẩu hoặc nghỉ việc.

### 2. Bộ đọc riêng `google-ads-reader`
Cùng khuôn [ADR-0035](0035-facebook-reader-isolation.md):
- **Cách ly:** non-root, filesystem chỉ đọc trừ thư mục khóa, không DB, không Docker socket.
- **Mạng:** giống bộ đọc Facebook: CRM gọi bộ đọc qua mTLS trên mạng nội bộ `reader-private`; bộ đọc ra Internet qua `reader-egress`. Mạng egress của VPS không lọc theo tên miền, nên giới hạn "chỉ `oauth2.googleapis.com` và `googleads.googleapis.com`" được bảo đảm trong code bộ đọc (từ chối mọi URL khác, không theo redirect, không dùng proxy), không phải ở tầng mạng.
- **Lưu khóa:**
  - File JSON được trình duyệt mã hóa (RSA-OAEP + AES-GCM, cùng cơ chế token Facebook), CRM chỉ chuyển tiếp phong bì.
  - Bộ đọc giải mã và lưu theo nguồn `gteam-<12 hex>`, kèm một bản khóa trước để quay lại (như [ADR-0088](0088-keep-previous-token-and-restore.md)).
  - Khóa không bao giờ tới CRM, log, audit, frontend hay URL.
- **Revision:** HMAC của khóa, giống Facebook. Mọi trang của một lượt đọc phải cùng revision.
- **Chỉ đọc bằng danh sách cố định:**
  - Bộ đọc tự dựng mọi truy vấn GAQL, không nhận GAQL, field hay URL từ CRM.
  - Chỉ gọi `googleAds:search`, không bao giờ gọi Mutate.
- **Kiểm vai trò khi lưu khóa:** đọc `customer_user_access` của MCC cho email service account. Chỉ nhận vai trò **READ_ONLY**; vai trò khác thì từ chối lưu và báo người dùng (fail-closed).
  - Cần kiểm lại bằng khóa thật xem service account có hiện trong `customer_user_access` không.
  - Nếu không hiện, phải quay lại hỏi người dùng. Không tự nới quy tắc này.

### 3. Dữ liệu trong CRM
Dùng **bảng riêng cho Google**, không đụng các bảng Facebook (khoảng 57 chỗ truy vấn `CampaignConnection` đang giả định Facebook):
- `GoogleAdsConnection`: Team, mã MCC, nguồn, revision.
- `GoogleAdsAccount`: customer id, tên, tiền tệ, múi giờ, trạng thái, còn đọc được không.
- `GoogleAdsCampaignDay`: account, campaign id, tên campaign, ngày, chi phí (micros và giá trị thập phân), tiền tệ, lần đọc.

Lượt đọc giữ snapshot theo revision như Facebook. Thiếu dữ liệu không thành 0.

### 4. Giai đoạn 1: chỉ xem thử
- Lưu khóa xong, màn Cấu hình kết nối, ô Google Ads hiện:
  - danh tính (email service account);
  - MCC;
  - danh sách tài khoản dưới MCC (`customer_client`, cả MCC con);
  - bảng **xem thử campaign**: tên, chi phí theo ngày cho một kỳ tối đa 31 ngày, đọc khi bấm "Đọc thử".
- **Chi phí Google chưa vào CPQC, báo cáo hay xếp hạng.** Người dùng xem tên campaign thật rồi chốt quy tắc gán nhân sự và sản phẩm bằng một ADR sau.
- Chưa chạy theo lịch tự động. Mỗi lần "Đọc thử" là 1 thao tác trên mỗi trang kết quả, nằm trong hạn mức Explorer 2.880 thao tác/ngày.

### 5. Giai đoạn 2 (ADR riêng, sau khi có khóa thật)
- Quy tắc gán campaign cho nhân sự và sản phẩm.
- Đưa vào CPQC và lịch đồng bộ.
- Nối với bảng tách Facebook/Google mà session khác làm.

## Kế hoạch triển khai

| Bước | Nội dung | Kiểm tra |
|---|---|---|
| 0 | Công ty chuẩn bị: Cloud project bật Google Ads API mức Explorer trở lên; service account có file JSON; email service account được thêm vào MCC của Team với vai trò Chỉ đọc. | Người dùng xác nhận |
| 1 | `apps/google-ads-reader`: server mTLS, ký JWT service account lấy access token, GAQL cố định (`customer_client`, `customer`, `campaign` + `metrics.cost_micros` theo `segments.date`), kiểm vai trò READ_ONLY, configurator (challenge/rotate/remove/restore), phân trang `next_page_token`, xử lý `RESOURCE_EXHAUSTED`. QA server dữ liệu giả, loại khỏi image. | Test đơn vị trên transport giả: chặn mọi đường không có trong danh sách, khóa không ra log, sai vai trò bị từ chối |
| 2 | CRM: 3 bảng và migration; `google/configuration/` (quyền như nguồn Team Facebook); `google/source/` (tài khoản); `google/preview/` (đọc thử, tối đa 31 ngày). | Test cho phép, thiếu quyền, ngoài Team, Kế toán/BackOffice bị chặn, không lộ khóa |
| 3 | Frontend: ô Google Ads hoạt động thật (nhập MCC và file JSON, mã hóa trên trình duyệt), thông tin nguồn, bảng tài khoản, bảng xem thử campaign. | E2E rộng 1280px và 375px, Leader/Nhân sự/Kế toán |
| 4 | VPS: thêm container reader (chứng thư mTLS mới, egress giới hạn), overlay CRM và frontend, migration chỉ thêm bảng. Sao lưu, có rollback. | Kiểm cách ly mạng; nhập khóa thật của một Team; so số với giao diện Google Ads |

## Consequences

- Thêm một dịch vụ giữ bí mật trên VPS. Phải theo dõi hạn chứng thư mTLS và việc xoay khóa.
- Vì Google không có quyền chỉ đọc ở mức khóa, an toàn dựa vào vai trò Chỉ đọc trên MCC cộng danh sách truy vấn cố định. Lộ file JSON thì người có file có thể làm mọi việc vai trò đó cho phép. Phải xóa khóa trong Cloud project ngay khi nghi lộ.
- Chi phí Google trễ vài giờ và có thể bị điều chỉnh sau (hoàn tiền click không hợp lệ). Xem thử chỉ là số tại lúc đọc.
- **Rollback:** tắt container reader, đặt lại image CRM và frontend cũ. Các bảng Google để nguyên, không ảnh hưởng Facebook.
