# ADR-0070 — Vị trí nhân sự và phạm vi bảng Ads

- Status: `Accepted`
- Date: `2026-11-09`
- Approval: Người sở hữu sản phẩm yêu cầu vị trí Ads/Test cho các Team, Kế toán/HR cho BackOffice; Thống kê và xếp hạng CRM chỉ hiện nhân sự chạy Ads.

## Quyết định

MRERP sở hữu `Employee.job_title`, độc lập cấp bậc và quyền truy cập. Dùng trường hiện có, không reset hoặc đổi UUID. HR/CEO chọn `Nhân sự chạy Ads`, `Nhân sự Test`; Team có code BACKOFFICE chọn `Kế toán`, `Hành chính nhân sự`. Trống là chưa xác định, không suy thành Ads. Không tự cấp quyền từ vị trí. Chuyển Team không tự đoán vị trí mới.

Context CRM và context xếp hạng ký sẵn có truyền thêm job_title/rank. CRM lọc dòng nhân sự sau tổng hợp bằng vị trí Ads, loại cấp bậc Leader/Manager/CEO. Tổng Team/ngày giữ nguyên, gồm chi phí Test, người bị ẩn và chưa phân bổ; không sửa Order, campaign, nguồn hoặc công thức. Bảng Test ERP giữ riêng và không thay đổi.

Bảng Ads ERP kiểm lại vị trí khi đọc snapshot; thay vị trí qua HR đánh dấu snapshot Ads cần cập nhật. Không dùng danh sách loại UUID trong môi trường làm nguồn phân loại cho các đường báo cáo này. Mọi tháng dùng cùng vị trí hiện tại; việc đổi vị trí chỉ thay dòng hiển thị, không viết lại nguồn lịch sử.

## Triển khai và kiểm chứng

Sao lưu trước cập nhật local, cập nhật backend/worker/frontend. Không cần migration schema. Gán hồ sơ chỉ theo phân loại đã xác nhận; Team chưa có danh sách để HR xác định, không tự gán hàng loạt. Kiểm thử quyền HR/CEO, Staff bị chặn, vị trí sai Team, audit/version; lọc Ads/Test/trống/Leader qua nhiều tháng, giữ tổng tiền và đồng hạng; giữ bảng Test và dữ liệu cũ.

Nguồn chuẩn: [People contract](../architecture/people-data-contract.md), [CRM contract](../architecture/crm-contract.md), [CRM requirements](../product/crm-requirements.md).
