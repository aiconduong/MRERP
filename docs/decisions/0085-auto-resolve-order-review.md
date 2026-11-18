# ADR-0085: Tự động xử lý "Cần kiểm tra" của đơn Webcake

- Status: `Accepted`
- Date: `2026-11-18`
- Deciders: Người dùng chốt ngày 18/11/2026 (kế hoạch "Tự động hoá Cần kiểm tra").
- Related source of truth: [Yêu cầu CRM](../product/crm-requirements.md), [CRM contract](../architecture/crm-contract.md)
- Related open decision: `Không có`
- Supersedes: phần duyệt tay đơn nghi trùng của [ADR-0066](0066-webcake-file-blacklist.md); bổ sung [ADR-0074](0074-webcake-order-ads-attribution.md).
- Superseded by: `Không có`
- Status rationale: Ngày 18/11 có 223 đơn chờ trên VPS. 171 đơn trong đó là đơn trùng phải xử lý tay từng đơn, nhưng hầu hết đã có quy tắc rõ.

## Decision

**Tự loại.** Đơn bị chuyển `excluded`: không ghi nhận, không cộng doanh số. Receipt và bằng chứng vẫn được giữ để audit, không xoá khỏi DB.

| Trường hợp | Mã lý do |
|---|---|
| Trùng khách / trùng số điện thoại: cùng SĐT + cùng sản phẩm + cùng ngày (luật trùng cũ). **Giữ đơn đến trước, loại các đơn sau.** | `duplicate_auto_excluded` |
| Không chọn sản phẩm nào (`book_selection_missing`) | `no_product_auto_excluded` |
| SĐT thiếu, sai định dạng hoặc ngoài 6–20 chữ số | `invalid_phone_auto_excluded` |
| SĐT trong blacklist | `phone_blacklisted` (như cũ) |

- **Đơn đến trước** là đơn có `received_at` nhỏ nhất, hoà thì so UUID, trong số các đơn chưa bị loại của nhóm. Nếu nhóm đã có đơn được ghi nhận, mọi đơn trùng sau đều bị loại.
- Nếu đơn đến trước còn chờ vì lý do khác (ví dụ chưa nhận diện Ads), nó vẫn chờ, và các đơn sau vẫn bị loại.
- Quyết định "Giữ là đơn riêng" đã có từ trước vẫn được tôn trọng.
- Luật tự loại áp dụng cả với đơn chưa nhận diện được Ads hoặc lệch nhân sự Ads.
- Mỗi lần tự loại ghi một dòng lịch sử `webcake.review` (`decision=auto_exclude`), hiện ở tab "Đã kiểm tra".
- Hàng chờ chỉ còn đơn `pending`; đơn blacklist không còn nằm trong hàng chờ.

**Vẫn chờ người xử lý.**
- Có chọn sản phẩm nhưng chưa có mapping.
- Thiếu họ tên.
- Lỗi tiền tệ / giá / ERP.
- Lệch nhân sự Ads (duyệt nhóm như cũ).
- Lỗi Facebook tạm thời (tự thử lại).

**Chọn nhân sự.** Đơn không nhận diện được Ads, tài khoản quảng cáo chưa cấp quyền, hoặc mã Ads trên form chưa khớp nhân sự, được người duyệt **chọn thẳng nhân sự** ở ô "Ghi nhận cho":
- Thao tác: `POST webcake/review/{uuid}/` với `action=assign_employee`.
- Nhân sự phải thuộc danh sách đủ điều kiện của Team đơn.
- Cần quyền ghi Team, đúng version và có lý do.
- Quyết định gắn với bằng chứng Ads lúc chọn. Worker ghi nhận đơn và cộng doanh số mà không cần thêm thao tác.
- Nếu bằng chứng đổi trước khi xử lý (ví dụ tài khoản vừa được cấp quyền), quyết định bị bỏ qua và đơn đi theo nhận diện bình thường.

**Đơn đã chờ từ trước.** Lệnh `manage.py auto_resolve_review [--dry-run]` áp các luật trên một lần, chỉ đọc dữ liệu đã lưu (không gọi Facebook / ERP):
- Đơn đầu của nhóm trùng được đưa lại cho worker ghi nhận.
- `--dry-run` chạy thật rồi hoàn tác, nên in đúng số đơn sẽ đổi.
- Chạy lại lần hai không đổi gì.

Đơn từ file Excel công ty giữ nguyên cách duyệt cũ. (Thay ngày 18/11/2026 — xem mục "File Excel công ty" cuối tài liệu.)

## Consequences

- **Doanh số:** đơn đầu của các nhóm trùng chưa có đơn nào được ghi nhận sẽ được cộng doanh số (trước đây cả nhóm đều chờ). Đơn bị loại vốn chưa được cộng, nên không có số nào giảm.
- **Rủi ro:** khách thật mua hai lần cùng sản phẩm trong cùng ngày sẽ mất đơn thứ hai. Người dùng chấp nhận.
- **Rollback:** đặt lại image cũ. Đơn đã tự loại không tự mở lại, và lịch sử audit cho biết đơn nào bị loại tự động.

## Bổ sung 18/11/2026 (người dùng chốt sau khi đối chiếu Sheet)

- **Ghi theo mã form khi tài khoản quảng cáo chưa cấp quyền.** Khi CRM không đọc được quảng cáo (`ads_lookup_invalid_data`, `ads_lookup_permission`) mà mã Ads trên form khớp đúng một nhân sự đủ điều kiện, đơn được ghi nhận cho người đó, như Sheet đang làm.
  - Lựa chọn tay ở "Ghi nhận cho" vẫn được ưu tiên.
  - Lỗi Facebook tạm thời không dùng luật này.
- **"Không chọn sản phẩm" chỉ khi khách thật sự không chọn.** Nếu form có lựa chọn mua (`radio_input_1`, `choice`, `product` hoặc `variations`) mà CRM chưa đọc được, đơn được giữ chờ (`selection_unread`), không tự loại.
  - Bộ đọc nhận thêm hai kiểu `Buy 1 "…" = …` và `Buy COMBO 2: 1 BOOK: "…" + … = …`.
  - 5 đơn ngày 16–17/11 bị loại nhầm vì hai kiểu này đã được mở lại.

## File Excel công ty — 18/11/2026

Người dùng chốt: trùng số điện thoại và sản phẩm thì chỉ nhận đơn đầu tiên, kể cả đơn nhập từ file Excel công ty.
- **Khóa trùng:** SĐT + sản phẩm + ngày, như cũ.
- **Khi xem trước và nhập file:**
  - CRM đã có đơn cùng khóa (đơn công ty đã ghi nhận, đơn đang chờ, hoặc đơn CRM cũ) thì dòng mới bị loại.
  - Nếu chưa có, dòng đặt sớm nhất trong file được nhận (giờ ở cột A, rồi số dòng); các dòng sau bị loại.
  - Dòng bị loại ghi lý do "Tự loại: trùng SĐT + sản phẩm + ngày, chỉ nhận đơn đầu tiên" trong kết quả xem trước và lịch sử file. Không tạo đơn, không vào hàng chờ.
- **Dòng đã chờ từ trước:** lệnh `manage.py auto_resolve_company_orders [--dry-run]` xử lý một lần.
  - Nhóm đã có đơn trong CRM thì loại hết.
  - Nếu chưa có, nhận dòng sớm nhất, loại phần còn lại.
  - Mỗi dòng ghi audit `company_order.keep|exclude` với `auto=true`.
  - Chạy lại không đổi gì.
- Thao tác Giữ / Loại tay cho dòng còn chờ vẫn hoạt động.
