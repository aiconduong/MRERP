# Shopee reader contract (ADR-0149)

Bộ đọc `shopee-reader` (`apps/node-backend/services/shopee-reader`) cùng khuôn `google-ads-reader` (ADR-0091): mTLS, không có CSDL, chỉ các lệnh đọc cố định. CRM không bao giờ nhận `partner_key`, access token hay refresh token.

## Nguồn

- Mỗi Team một nguồn, mã `steam-[a-f0-9]{12}` (CRM tạo, giống `gteam-…` của Google).
- Bản ghi nguồn (thư mục bí mật, quyền 600): `partner_id` (số), `partner_key` (chuỗi), `environment` (`live` | `test`).
- Token theo shop: `tokens/<source>/<shop_id>.json` = `{access_token, refresh_token, access_expires_at, refresh_expires_at, main_account_id?, shop_name?, region?, authorized_at}`. Ghi bằng file tạm rồi rename, quyền 600.
- Làm mới token: trước khi gọi API mà access token còn < 10 phút, hoặc gặp lỗi token hết hạn. Mỗi nguồn và shop một khoá để hai lượt không cùng làm mới (refresh token dùng một lần). Refresh lỗi vĩnh viễn thì shop ở trạng thái `reauthorize`.

## Cổng 8443 (GET, dữ liệu). Mọi lệnh nhận `?revision=` (sha256 của bản ghi nguồn) như Google.

| Đường | Tham số | Trả về |
|---|---|---|
| `/v1/<source>/status` | | `{configured, partner_id, environment, shops:[{shop_id, shop_name, region, state: ok|reauthorize, refresh_expires_at, authorized_at}]}` |
| `/v1/<source>/auth-link` | `redirect` (phải bắt đầu `https://mrecom.vn/` hoặc tên miền cấu hình trong env `SHOPEE_REDIRECT_PREFIX`) | `{url}`: link `/api/v2/shop/auth_partner` đã ký |
| `/v1/<source>/authorize` | `code`, và `shop_id` hoặc `main_account_id` | Đổi code lấy token (`/api/v2/auth/token/get`), lưu token từng shop (với tài khoản chính: mọi shop trong `shop_id_list`), đọc tên shop (`/api/v2/shop/get_shop_info`). Trả `{shops:[…]}` như `status` |
| `/v1/<source>/costs` | `shop`, `from`, `to` (ISO, ≤ 30 ngày, không quá hôm nay) | `{shop_id, currency, data:[{date, expense, impression, clicks, direct_order, direct_gmv}]}` từ `/api/v2/ads/get_all_cpc_ads_daily_performance` |
| `/v1/<source>/orders` | `shop`, `from`, `to` (ISO, ≤ 15 ngày theo giờ tạo đơn) | `{shop_id, data:[{order_sn, create_time, update_time, order_status, total_amount, currency}]}`: `/api/v2/order/get_order_list` (`time_range_field=create_time`, phân trang hết) rồi `/api/v2/order/get_order_detail` (≤ 50 mã mỗi lần, chỉ các trường trên). Không trả tên, số điện thoại, địa chỉ người mua |

Lỗi: `{error: invalid_data|not_configured|revision|permission|reauthorize|rate_limited|upstream|unavailable}`, giống Google.

## Cổng 8444 (POST, cấu hình, thư mục chứng chỉ riêng)

`/configuration/status | challenge | rotate | restore | remove`: y hệt Google. Phong bì mã hoá trên trình duyệt chứa `{partner_id, partner_key, environment}`. `rotate` không xoá token shop (đổi `partner_key` không làm mất uỷ quyền); `remove` xoá cả bản ghi và token.

## Chỉ đọc

Bộ đọc chỉ gọi đúng các đường Shopee: `/api/v2/shop/auth_partner` (chỉ tạo link), `/api/v2/auth/token/get`, `/api/v2/auth/access_token/get`, `/api/v2/shop/get_shop_info`, `/api/v2/ads/get_all_cpc_ads_daily_performance`, `/api/v2/order/get_order_list`, `/api/v2/order/get_order_detail`. Mọi đường khác bị từ chối trước khi gửi.

## Ký request (Shopee Open Platform v2)

- Host: live `https://partner.shopeemobile.com`, test `https://partner.test-stable.shopeemobile.com`.
- Mức đối tác: `sign = HMAC_SHA256(partner_key, partner_id + path + timestamp)`.
- Mức shop: `sign = HMAC_SHA256(partner_key, partner_id + path + timestamp + access_token + shop_id)`.
- Ngày của Ads API dạng `DD-MM-YYYY`. Tên trường và giới hạn phải kiểm lại bằng app thật trước khi tính vào báo cáo.
