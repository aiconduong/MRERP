# ADR-0115: CRM chỉ đọc nguồn, chặn mọi đường sửa ngược lại nguồn

- Status: `Accepted`
- Date: `2026-11-28`
- Deciders: Người dùng, 28/11/2026:
  - "Chúng ta sẽ chỉ muốn CRM được đọc không được sửa, không được làm bất cứ thứ gì khác, BLOCK MỌI ĐƯỜNG CHỈNH SỬA NGƯỢC LẠI NGUỒN - CHỈ ĐƯỢC PHÉP ĐỌC";
  - "Làm 1 và 2" (chặn trong code; gỡ tiện ích gắn API hàng loạt).
- Related source of truth: [ADR-0107](0107-webcake-workspace-sweep-and-bulk-attach.md), [ADR-0111](0111-ladipage-orders-from-pancake-pos.md), [ADR-0091](0091-google-ads-reader-per-team-mcc.md)
- Supersedes: [ADR-0107](0107-webcake-workspace-sweep-and-bulk-attach.md) §2 (gắn API hàng loạt bằng tiện ích Chrome)
- Superseded by: `Không có`
- Status rationale: rà ngày 28/11, code CRM chỉ gửi lệnh đọc tới Webcake, POS, Facebook và Google. Facebook và Google còn bị chặn thêm ở khóa: token Facebook có quyền ngoài `ads_read` bị từ chối, tài khoản Google phải ở vai trò Chỉ đọc. Còn hở ba chỗ: khóa Webcake và khóa POS có quyền ghi, chỉ được code giữ; và tiện ích Chrome gắn API hàng loạt **có sửa** Webcake.

## Decision

1. **Chốt chặn trong code** (`crm_domain/source_guard.py`):
   - mọi kết nối của CRM tới máy chủ nguồn (Webcake, POS Pancake, Facebook, Google, LadiPage) đi qua chốt này;
   - chỉ lệnh đọc (GET, không kèm nội dung) được đi. Lệnh khác bị chặn trước khi rời máy, với lỗi `source_write_blocked`.
2. **Bộ đọc Google** chỉ cho gửi `googleAds:search` và lệnh lấy token. Mọi lệnh khác (`mutate`, tải lên…) bị chặn trước khi gửi.
3. **Bộ đọc Facebook** giữ nguyên: chỉ GET, danh sách đường dẫn cố định, chỉ nhận token chỉ đọc.
4. **Test bắt buộc** (`test_source_guard.py`). Test hỏng khi:
   - có module mới mở kết nối mạng mà không qua chốt chặn;
   - module nội bộ gọi thẳng tới máy chủ nguồn;
   - bộ đọc Facebook có lệnh không phải GET;
   - bộ đọc Google có lệnh `mutate`;
   - tiện ích gắn hàng loạt quay lại repo.
5. **Gỡ tiện ích Chrome "Gán API hàng loạt"** (`apps/webcake-attach-extension/`). Bản cũ được chuyển ra `output/removed/`, ngoài repo. Leader gỡ tiện ích đã cài ở `chrome://extensions`.

## Consequences

- Page Webcake mới phải được gắn cấu hình API bằng tay trong Webcake. Việc này do người, không phải CRM.
- CRM vẫn tự đọc đơn mọi page bằng khóa đọc (ADR-0107 §1, chỉ đọc), nên page chưa gắn không mất đơn.
- Webhook (nguồn gửi đơn sang CRM) không đổi: đây là chiều nguồn → CRM.
- Khóa Webcake và khóa POS vẫn có quyền ghi ở phía nguồn. Muốn chặn cả ở khóa, Leader tạo tài khoản chỉ được xem rồi lấy khóa của tài khoản đó. Việc này chưa làm.
