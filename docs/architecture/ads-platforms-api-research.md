# Khảo sát API quảng cáo Google, TikTok và Shopee

Ngày khảo sát: 18/11/2026. Trạng thái: **Chưa quyết định**. Đây là ghi chú nghiên cứu, chưa phải contract. Tài liệu không chốt kiến trúc, quyền hoặc lịch đồng bộ cho bất kỳ nền tảng nào. Mọi lựa chọn thuộc [OD-29](../decisions/open-decisions.md) và cần ADR được chấp nhận trước khi hiện thực.

Mục tiêu: tìm cho từng nền tảng những API tương đương với các thao tác Facebook Reader đang dùng ([contract](facebook-reader-contract.md), `apps/facebook-reader`). Nguồn là tài liệu chính thức đọc ngày 18/11/2026; tài liệu nhà cung cấp có thể đổi.

## 1. Những gì Facebook Reader đang đọc

| # | Thao tác | Graph API hiện dùng |
|---|---|---|
| F1 | Kiểm token chỉ đọc | `me/permissions`: bắt buộc `ads_read`, chặn token có quyền ghi |
| F2 | Nhận diện nguồn | `me`, `app`, `{business}/system_users` |
| F3 | Danh sách tài khoản quảng cáo | `me/adaccounts` → `id,name,currency,timezone_name` |
| F4 | Thông tin một tài khoản | `act_ID` với cùng trường |
| F5 | Danh sách campaign | `act_ID/campaigns` → `id,name,status` |
| F6 | Chi phí theo ngày, cấp campaign | `act_ID/insights`: `level=campaign`, `time_increment=1`, `spend`, `account_currency`; tối đa 31 ngày |
| F7 | Kết quả chuyển đổi | `actions` với `fb_pixel_lead` / `fb_pixel_complete_registration`, `action_report_time=impression` |
| F8 | Xác minh Ad → Campaign cho đơn Webcake | GET `{ad_id}` và `{campaign_id}` với trường cố định |
| F9 | Phân trang, giới hạn tốc độ, lỗi | cursor `after`; header `X-Business-Use-Case-Usage`; mã 4/17/32/613/190 |

## 2. Google Ads API

Phiên bản mới nhất là v26.2 (11/11/2026). Báo cáo đọc bằng GAQL qua `POST https://googleads.googleapis.com/v26/customers/{id}/googleAds:search`. Có thể gọi REST bằng thư viện chuẩn, không bắt buộc dùng thư viện của Google.

| # | Tương đương Google |
|---|---|
| F1 | Không có scope chỉ đọc: scope duy nhất `https://www.googleapis.com/auth/adwords`. Muốn giữ chỉ đọc thì cấp vai trò Chỉ đọc trong Google Ads cho danh tính dùng API, và Reader chỉ gọi `googleAds:search`, không gọi Mutate. Cách kiểm vai trò bằng API (ví dụ `customer_user_access`) cần thử với quyền Chỉ đọc |
| F2 | Google Cloud project + service account (được thêm thẳng bằng email trong Quản trị → Truy cập của Google Ads, không cần domain-wide delegation) hoặc OAuth người dùng. Tài khoản người quản lý (MCC) đóng vai trò như BM; header `login-customer-id` khi đi qua MCC |
| F3 | `CustomerService.ListAccessibleCustomers` + GAQL `customer_client` trên MCC |
| F4 | `customer.id, customer.descriptive_name, customer.currency_code, customer.time_zone` |
| F5 | `campaign.id, campaign.name, campaign.status, campaign.advertising_channel_type` |
| F6 | `SELECT campaign.id, segments.date, metrics.cost_micros FROM campaign WHERE segments.date BETWEEN …`; chia `cost_micros` cho 1.000.000, tiền tệ lấy từ `customer` |
| F7 | `conversion_action` + `segments.conversion_action`, `metrics.conversions` (theo ngày tương tác) hoặc `metrics.conversions_by_conversion_date`. Phải chạy thành câu truy vấn riêng, không gộp với chi phí |
| F8 | Tham số URL `{campaignid}`, `{creative}` và `gclid`; xác minh bằng `ad_group_ad` hoặc `click_view` (mỗi truy vấn một ngày, tối đa 90 ngày trước). Performance Max không có ID quảng cáo riêng |
| F9 | `next_page_token` (trang tiếp không tính quota); `RESOURCE_EXHAUSTED`/`QuotaError`; lỗi `AuthenticationError`, `AuthorizationError`, `CLOUD_PROJECT_NOT_APPROVED_FOR_PRODUCTION` |

Quyền truy cập: developer token đã bị bỏ từ 09/09/2026, cấp độ truy cập gắn với Cloud project. Test chỉ dùng được tài khoản thử. Explorer cho 2.880 thao tác/ngày trên tài khoản thật. Basic cho 15.000 thao tác/ngày, cần xác minh thương hiệu. Standard không giới hạn, cần duyệt thủ công. Mỗi request `Search`/`SearchStream` tính một thao tác.

Khác biệt cần tính trước: chi phí trễ vài giờ và có thể được điều chỉnh sau (hoàn tiền click không hợp lệ). Chuyển đổi mặc định tính theo ngày tương tác, còn Facebook Reader đang tính theo thời điểm hiển thị, nên số không so 1:1.

## 3. TikTok API for Business (Marketing API)

Báo cáo và OAuth đã có bản v2.0. Các endpoint quản lý đối tượng (advertiser, campaign, ad) vẫn ở v1.3. Header xác thực là `Access-Token`, không phải `Authorization: Bearer`.

| # | Tương đương TikTok |
|---|---|
| F1 | Quyền được chọn theo nhóm khi tạo app. Response `/v2.0/oauth2/access_token/` trả mảng `scope`, dùng được để kiểm token không có quyền ngoài phạm vi. Bảng mã scope ↔ quyền cần đối chiếu trong cấu hình app |
| F2 | App (app_id/secret) + ủy quyền từ tài khoản quảng cáo hoặc Business Center. Business Center đóng vai trò như BM |
| F3 | `advertiser_ids` trong response cấp token; `/v1.3/oauth2/advertiser/get/` |
| F4 | `/v1.3/advertiser/info/` (tên, tiền tệ, múi giờ) |
| F5 | `/v1.3/campaign/get/` |
| F6 | `POST /open_api/v2.0/report/integrated/get/`, `dimensions=["campaign_id","stat_time_day"]`, `metrics=["spend",…]`; tối đa 30 ngày khi chia theo ngày; ngày theo múi giờ tài khoản; một request nhận tối đa 20 advertiser |
| F7 | Các metric chuyển đổi trong cùng báo cáo; tên metric cụ thể theo sự kiện cần chọn khi thiết kế |
| F8 | Tham số URL động của TikTok (ví dụ `__CAMPAIGN_ID__`, `__CID__`) + `ttclid`; xác minh bằng `/v1.3/ad/get/` |
| F9 | Phân trang `page`/`page_size`; mã `code` và `subcode` trong body; báo cáo đồng bộ cắt ở 20.000 ad, khi vượt phải lọc theo campaign hoặc dùng báo cáo bất đồng bộ `/report/task/*` |

Token: mặc định là token dài hạn không hết hạn; có thể chọn token ngắn hạn 24 giờ kèm refresh token 365 ngày (`is_long_term=false`). auth_code chỉ dùng một lần trong một giờ.

Lưu ý: v2.0 bỏ báo cáo GMV Max khỏi `report/integrated/get`. Nếu công ty chạy quảng cáo TikTok Shop (GMV Max) thì cần khảo sát thêm endpoint riêng. Từ 01/01/2027 TikTok ngừng tạo một số loại campaign Manual cũ; việc này không ảnh hưởng thao tác chỉ đọc.

## 4. Shopee Open Platform — module Ads

Shopee Ads là quảng cáo trong sàn, đo bằng đơn và GMV của shop chứ không bằng lead. Đơn vị là shop (`shop_id`), không có khái niệm tài khoản quảng cáo riêng.

| # | Tương đương Shopee |
|---|---|
| F1 | Không có scope chỉ đọc. Quyền theo loại app (ví dụ Seller In House System, Ads Service), mỗi loại gồm cả API ghi. Hàng rào chỉ đọc phải nằm ở danh sách đường dẫn cố định trong Reader |
| F2 | `partner_id` + `partner_key` của app; shop ủy quyền cho app. Mỗi request ký HMAC-SHA256 trên `partner_id`, đường dẫn, `timestamp`, `access_token`, `shop_id`; timestamp hết hạn sau 5 phút |
| F3 | `v2.public.get_shops_by_partner`; `v2.merchant.get_shop_list_by_merchant` nếu dùng merchant |
| F4 | `v2.shop.get_shop_info`; số dư `v2.ads.get_total_balance` |
| F5 | `v2.ads.get_product_level_campaign_id_list` (`ad_type` all/auto/manual, `offset`, `limit`, `has_next_page`) và `get_product_level_campaign_setting_info` |
| F6 | Cấp shop: `v2.ads.get_all_cpc_ads_daily_performance` → `expense`, `impression`, `clicks`. Cấp campaign: `v2.ads.get_product_campaign_daily_performance` (tối đa 100 campaign mỗi lần) → `expense`, `ad_name`, `ad_type`, `campaign_placement`. GMV Max: `get_gms_campaign_performance` |
| F7 | `direct_order`/`broad_order`, `direct_gmv`/`broad_gmv`, `direct_roi`/`broad_roi`; cửa sổ quy đổi 7 ngày sau click |
| F8 | Không có tương đương: đơn sàn được Shopee tự quy cho quảng cáo, không đi qua URL Webcake |
| F9 | Lỗi trong body (`error`, `message`); giới hạn `ads.rate_limit.exceed_partner_api`, `exceed_shop_api`, `exceed_api` |

Giới hạn báo cáo: ngày dạng `DD-MM-YYYY`; khoảng tối đa 1 tháng; chỉ đọc trong 6 tháng gần nhất; `start_date` phải khác `end_date`, dữ liệu một ngày lấy qua API theo giờ.

Token: `access_token` hết hạn sau 4 giờ. `refresh_token` có hạn 30 ngày và chỉ dùng được một lần; mỗi lần làm mới trả refresh token mới. Reader phải lưu cặp token mới an toàn ngay sau mỗi lần làm mới. Shop có thể phải ủy quyền lại theo định kỳ; thời hạn ủy quyền cần kiểm khi tạo app.

## 5. So sánh nhanh

| Tiêu chí | Facebook (hiện tại) | Google Ads | TikTok | Shopee Ads |
|---|---|---|---|---|
| Quyền chỉ đọc ở mức token | Có (`ads_read`) | Không, dựa vào vai trò trong Google Ads | Có theo nhóm quyền của app | Không |
| Xoay vòng token | Token hệ thống | Service account hoặc refresh token OAuth | Dài hạn hoặc 24 giờ + refresh 365 ngày | 4 giờ, refresh 30 ngày dùng một lần |
| Khoảng ngày tối đa mỗi lần | 31 ngày (Reader tự giới hạn) | Không giới hạn cứng | 30 ngày khi chia ngày | 1 tháng, trong 6 tháng gần nhất |
| Kết quả chính | Lead/đăng ký pixel | Conversion action | Metric chuyển đổi | Đơn/GMV trong sàn |
| Xác minh ID từ URL đơn | Có | Có (ValueTrack, gclid) | Có (macro, ttclid) | Không áp dụng |

## 6. Câu hỏi cần chốt

Các câu hỏi dưới đây được gom vào [OD-29](../decisions/open-decisions.md):

1. Nền tảng nào làm trước, và chi phí từng nền tảng có vào báo cáo CPQC chung không.
2. Ai sở hữu Google Cloud project/MCC, TikTok app/Business Center, Shopee app/shop ủy quyền.
3. Mỗi nền tảng có Reader riêng cô lập credential như [ADR-0035](../decisions/0035-facebook-reader-isolation.md) không.
4. Với Google và Shopee không có quyền chỉ đọc ở mức token: chấp nhận vai trò Chỉ đọc cộng danh sách đường dẫn cố định trong Reader hay cần thêm kiểm soát.
5. Lưu và xoay vòng refresh token Shopee (dùng một lần) ở đâu, khi Reader hiện có filesystem read-only.
6. Quy tắc đối chiếu chuyển đổi khác nhau giữa các nền tảng (thời điểm hiển thị, ngày tương tác, 7 ngày sau click) hiển thị thế nào để không cộng lẫn.

## 7. Nguồn

- Google: [release notes](https://developers.google.com/google-ads/api/docs/release-notes), [access levels](https://developers.google.com/google-ads/api/docs/api-policy/access-levels), [developer token sunset](https://developers.google.com/google-ads/api/docs/first-call/dev-token), [service accounts](https://developers.google.com/google-ads/api/docs/oauth/service-accounts), [quotas](https://developers.google.com/google-ads/api/docs/best-practices/quotas), [click_view](https://developers.google.com/google-ads/api/fields/v26/click_view).
- TikTok: [API reference v2.0](https://business-api.tiktok.com/portal/docs/api-reference/v2.0), [synchronous report v2.0](https://business-api.tiktok.com/portal/docs/run-a-synchronous-report/v2.0), [advertiser access token v2.0](https://business-api.tiktok.com/portal/docs/obtain-an-advertiser-access-token/v2.0).
- Shopee: [get_all_cpc_ads_daily_performance](https://open.shopee.com/documents/v2/v2.ads.get_all_cpc_ads_daily_performance?module=127&type=1), [get_product_campaign_daily_performance](https://open.shopee.com/documents/v2/v2.ads.get_product_campaign_daily_performance?module=127&type=1), [get_product_level_campaign_id_list](https://open.shopee.com/documents/v2/v2.ads.get_product_level_campaign_id_list?module=127&type=1), [refresh_access_token](https://open.shopee.com/documents/v2/v2.public.refresh_access_token?module=104&type=1).
