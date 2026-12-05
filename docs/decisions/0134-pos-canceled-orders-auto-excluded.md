# ADR-0134: Đơn POS đã hủy tự loại, đơn POS còn mới chờ giá

- Status: `Accepted`
- Date: `2026-12-04`
- Deciders: Người dùng, 04/12/2026. Người dùng đọc đề xuất "Đơn đã hủy trên POS: CRM tự gạt ra, không tính doanh số và không bắt ai kiểm tra nữa. Đơn chưa gọi được khách: để nguyên. Khi sale gọi xong và chốt giá trên POS, CRM tự tính." rồi trả lời "Đồng ý, làm đi".
- Related source of truth: [CRM contract](../architecture/crm-contract.md), [ADR-0085](0085-auto-resolve-order-review.md), [ADR-0111](0111-ladipage-orders-from-pancake-pos.md), [ADR-0130](0130-pos-marketer-as-ads-code.md)
- Related open decision: `Không có`
- Supersedes: `Không có`
- Superseded by: `Không có`
- Status rationale: Người dùng duyệt ngày 04/12/2026.

## Context

- Ngày 04/12/2026, "Cần kiểm tra" trên prod có 421 đơn chờ. Trong đó Thái Lan 279 và Malaysia 75 đơn chờ vì "Chưa xác định tiền tệ".
- Đọc lại các đơn này trên POS (chỉ đọc):
  - Thái, mẫu 50 đơn: 40 đã hủy (37 gắn thẻ đơn trùng), 9 còn "mới", 1 đã gửi.
  - Malaysia, đủ 75 đơn: 56 đã hủy, 19 còn "mới".
- Lúc khách đặt, POS ghi tiền 0 và giá sản phẩm 0. Vì vậy CRM không có giá, và đơn nằm chờ mãi.
- Sale chốt giá trên POS thì đơn có tiền. Bộ đọc POS đọc lại đơn theo giờ cập nhật, nên đơn sẽ tự được tính. Đơn đã hủy thì không bao giờ có giá, nên nằm lại mãi ở "Cần kiểm tra".

## Decision

- **Đơn POS có trạng thái 6 ("Đã hủy") mà chưa được tính tiền:**
  - CRM tự loại với lý do `pos_canceled`, hiển thị "Tự loại: POS đã huỷ đơn";
  - không có doanh số, không vào "Cần kiểm tra";
  - đơn và bằng chứng nhận được vẫn giữ, có Audit như các luật tự loại khác (ADR-0085).
- **Đơn POS còn mới (chưa có giá):** giữ nguyên chờ. Khi sale đặt giá trên POS, bộ đọc POS đọc lại và tính theo luật thường (ADR-0111).
- **Đơn đã tính tiền mà sau đó bị hủy trên POS:** không tự đổi. Tiền đã tính không đổi âm thầm. Việc trừ đơn đã tính cần quyết định riêng.
- **Đơn người duyệt đã quyết:** không đổi.
- Chỉ bộ đọc POS của CRM được báo "đã hủy". Webhook gửi trạng thái này bị bỏ qua.
- **Đơn đang chờ từ trước:**
  - chạy lệnh `apply_pos_canceled --team … --from … [--commit]` một lần cho mỗi Team; mặc định chỉ chạy thử;
  - lệnh đọc lại POS các đơn đang chờ, rồi đưa đơn đã hủy và đơn đã có giá qua đường nhận đơn thường;
  - đơn còn mới để nguyên;
  - lệnh in số đơn theo từng loại, không in SĐT hay tên khách;
  - phải chạy ở image của history worker, nơi đọc được POS.

## Consequences

- Phần lớn đơn chờ của Thái Lan và Malaysia rời khỏi "Cần kiểm tra". Doanh số không đổi, vì các đơn này chưa từng được tính.
- Số đơn CRM có thể còn lệch Sheet ở các đơn đã hủy mà Sheet vẫn đếm. Đây là chủ đích: đơn hủy không có doanh số.
- Rollback: trả bản trước để đơn hủy mới lại chờ như cũ. Đơn đã tự loại giữ trạng thái; Audit `webcake_webhook.decision` có lý do `pos_canceled` để tìm lại nếu cần.
