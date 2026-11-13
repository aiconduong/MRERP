# ADR-0071 — Ô tỷ giá doanh số PHP/VND

- Status: `Accepted`
- Date: `2026-11-09`
- Approval: Người sở hữu yêu cầu bỏ thuyết minh và thêm một ô cấu hình PHP/VND.

## Quyết định

CRM sở hữu SalesExchangeRate theo Team/tháng báo cáo, mặc định 398 theo mức đã chốt. Ô PHP → VND nằm trên thanh công cụ Thống kê; Enter hoặc blur lưu. CEO/Kế toán sửa trong phạm vi ghi hiện có; các vai trò khác chỉ xem. Không cấp quyền mới từ job_title.

PUT nhận team, month, rate, version; số dương tối đa 4 số thập phân, version cũ trả 409. Ghi nguyên tử kèm audit trước/sau. Giá gốc PHP, ship, Order và số đơn không thay đổi. Báo cáo quy đổi (tiền hàng + ship) bằng tỷ giá tháng tương ứng; sửa một tháng chỉ tính lại phần PHP của Team/tháng đó, không đổi CPQC USD hoặc dữ liệu VND/nguồn lịch sử. Chưa cấu hình tháng mới dùng mặc định 398.

Fingerprint/cache báo cáo chứa phiên bản tỷ giá; publication outbox yêu cầu xếp hạng cập nhật đúng tháng. Không xóa dữ liệu hoặc truy cập Sheet/Apps Script. Migration chỉ bổ sung bảng cấu hình, không backfill Order.

## Kiểm chứng và vận hành

Kiểm thử số tiền 699 + 80, sửa 398 thành 400 trong QA: 310.042 thành 311.600 VND, số đơn/CPQC giữ nguyên, PHP không đổi. Kiểm tra phạm vi, quyền, dữ liệu lỗi, phiên bản cũ, save lặp và identity bị từ chối. Sao lưu CRM trước migration; giữ image cũ. Rollback image không xóa bảng mới; mức mặc định của image cũ không đọc override nên phải ghi nhận cấu hình trước khi rollback nếu đã sửa tỷ giá.
