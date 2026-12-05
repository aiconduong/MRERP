# ADR-0137: Đơn POS đã tính mà sale sửa hoặc hủy trên POS được tính lại theo bản mới nhất

- Status: `Accepted`
- Date: `2026-12-04`
- Deciders: Người dùng, 04/12/2026. Sau khi xem 140 đơn Thái đã tính có thay đổi trên POS, người dùng trả lời "Duyệt cập nhật".
- Related source of truth: [CRM contract](../architecture/crm-contract.md), [ADR-0111](0111-ladipage-orders-from-pancake-pos.md), [ADR-0130](0130-pos-marketer-as-ads-code.md), [ADR-0133](0133-pos-campaign-as-ads-code.md), [ADR-0134](0134-pos-canceled-orders-auto-excluded.md)
- Related open decision: `Không có`
- Supersedes: một phần [ADR-0111](0111-ladipage-orders-from-pancake-pos.md). Ngoại lệ "tiền đã tính không đổi" được phép thông qua lệnh có Audit, chỉ cho tháng hiện tại.
- Superseded by: `Không có`
- Status rationale: Người dùng duyệt ngày 04/12/2026.

## Context

- Khi chạy ADR-0133, lệnh để lại 140 đơn Thái đã tính mà nội dung khác bản trên POS. Đọc lại POS thì thấy:
  - 131 đơn: sale đổi gói sau khi CRM đã tính, ví dụ "Buy 1 … = 399 THB" thành "Buy 3 … = 449 THB";
  - 7 đơn: đã hủy trên POS;
  - 2 đơn: đổi tên khách kèm đổi gói.
- Theo ADR-0111, tiền đã tính không tự đổi. CRM vì thế giữ gói rẻ, tiền thấp hơn Sheet và người cũ. Đơn đã hủy vẫn được cộng tiền.

## Decision

- **Lệnh `apply_pos_updates --team … --from … [--all] [--commit]`** tính lại các đơn đó theo bản POS mới nhất. Mặc định chỉ chạy thử.
- Với từng đơn đã tính mà POS đã sửa, trong một transaction:
  1. ghi Audit `pos_counted.recounted`: tiền, người (binding), revision, ngày, mã cũ, và gói, tiền, trạng thái mới;
  2. gỡ dòng doanh số cũ và đơn trên màn Đơn hàng, rồi xuất bản lại tháng;
  3. đưa bản POS mới nhất qua đường nhận POS thường (ADR-0111).
- Sau đó các luật hiện có tự quyết lại:
  - gói và tiền;
  - người theo campaign (ADR-0133);
  - đơn lặp, danh sách đen;
  - đơn đã hủy bị loại với lý do `pos_canceled` (ADR-0134).
- Ngày của đơn là ngày tạo trên POS, không đổi.
- **Phạm vi:**
  - mặc định chỉ các đơn mà bản mới cũng đổi người, đúng nhóm người dùng đã xem và duyệt;
  - `--all` lấy mọi đơn đã tính có thay đổi. Chạy `--all` cần người dùng duyệt riêng sau khi xem số chạy thử.
- **Không đụng:**
  - đơn đổi số điện thoại hoặc giờ tạo, vì không còn chắc là cùng một đơn;
  - đơn người duyệt đã quyết;
  - đơn trên màn Đơn hàng đã dùng ở nơi khác (đối soát);
  - tháng đã qua.
- Ngoài lệnh này, đường đọc POS tự động vẫn không đổi tiền đã tính (ADR-0111).

## Consequences

- Doanh số Thái tăng theo gói đã upsell. 7 đơn hủy ra khỏi doanh số. Đơn về đúng người theo campaign.
- Đơn đổi tên khách có thể chuyển sang "Cần kiểm tra" vì khác khách trên bản đã lưu. Người duyệt quyết.
- Khi đang tính lại, nếu một đơn không qua được luật (ví dụ thiếu giá), đơn đó chờ ở "Cần kiểm tra" và tạm không có trong doanh số.
- Rollback: Audit `pos_counted.recounted` ghi đủ tiền và người cũ để khôi phục bằng tay nếu người dùng yêu cầu. Có bản `pg_dump` trước khi chạy.
