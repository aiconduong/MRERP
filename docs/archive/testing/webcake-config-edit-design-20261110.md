# Rà soát thiết kế sửa cấu hình Webcake — 10/11/2026

**Kết luận: Ship trong phạm vi giao diện đã rà soát; không có lỗi thiết kế trọng yếu cần sửa trước bàn giao.** Đây là bằng chứng thiết kế cho nút bút, đổi tên và xác nhận xóa, không thay trạng thái nghiệm thu CRM hoặc kiểm chứng xóa trên production.

## Phạm vi và hướng thiết kế

MRECRM sở hữu cấu hình. Theo [yêu cầu CRM](../../product/crm-requirements.md), [ADR-0068](../../decisions/0068-webcake-employee-connections.md) và [contract CRM](../../architecture/crm-contract.md), giữ nhận diện vàng/đen hiện hành và bảng cấu hình gọn. Nút bút cạnh “Lấy cấu hình” mở editor một trường tên; không mở rộng thành màn hình quản trị kết nối mới.

- Nút bút có tên truy cập chứa tên cấu hình, vùng bấm tối thiểu 40 × 40 px và focus rõ. Quyền hiện nút lấy từ `can_manage`; server vẫn kiểm write scope riêng.
- “Tên cấu hình” và “Lưu tên” nói đúng thao tác. Ghi chú giải thích chỉ đổi nhãn trong CRM, giữ URL/khóa. Tên trống hoặc chưa đổi không lưu được; giới hạn 120 ký tự, có trạng thái đang lưu và lỗi tại editor.
- “Xóa cấu hình” mở xác nhận riêng, hiển thị tên cấu hình và hậu quả ngừng nhận đơn mới, giữ đơn/doanh số cũ. Có “Quay lại” và nút đóng; hành động cuối dùng nhãn xóa rõ ràng và màu nguy hiểm. Không gửi lệnh xóa ở lần bấm đầu.
- Phạm vi Cá nhân/Dùng chung Team hiện trong bảng. Backend lưu trạng thái thu hồi riêng từng credential, giữ page/ownership, lịch sử và dữ liệu doanh số; API Team và cá nhân không thu hồi chéo. Phiên bản cũ trả lỗi yêu cầu làm mới, không ghi đè âm thầm.
- Editor dùng dialog hiện có, nhãn trường thực, autofocus và cơ chế trả focus về nút mở. Nút thao tác khóa khi đang lưu/xóa để tránh gửi lặp.

## Bằng chứng và giới hạn

Đã đọc `WebcakeWorkspace.tsx`, `webcake-workspace.css`, `OrderOverlay.tsx` và các điểm kiểm scope/thu hồi trong backend Webcake. Một lượt xem ảnh gộp gồm ảnh VPS `tmp/webcake-config-edit/vps-editor.jpg` và ảnh QA `webcake-config-edit-1360.png`, `webcake-config-edit-390.png` dưới thư mục `.impeccable/review` của frontend. Không sao chép ảnh production vào tài liệu.

Ảnh VPS là căn cứ nhận diện: panel bên phải, nền sáng, chữ đen và hành động lưu vàng khớp CRM. Hai ảnh fixture QA cho thấy trường tên, ghi chú và thao tác đọc được ở 1360/390 px; fixture thiếu theme app đầy đủ nên không dùng để kết luận diện mạo production trên mobile.

Theo kết quả QA được bàn giao: E2E đạt đổi tên, tải lại, hủy, xung đột phiên bản và xác nhận xóa; 192 tests backend Webcake đạt. Lượt rà soát này không chạy lại các test đó, không mở browser và không sửa app. Xóa chỉ được kiểm thử với dữ liệu giả; thao tác đi vào xác nhận xóa trên VPS đã bị automatic approval review từ chối ở lượt trước, nên không có bằng chứng xóa production.

Tiêu chí nghiệm thu tiếp tục theo [cổng sản phẩm](../../04-tieu-chi-nghiem-thu.md) và [test strategy](../../testing/test-strategy.md). Không thay `DESIGN.md` gốc và không mở rộng thành audit CRM.
