# Webhook VPS thử — 10/11/2026

## Phạm vi

VPS 2 CPU/4GB, HTTPS crm.hdglab1131.online. Không đổi local, Sheet/Apps Script,
page chạy quảng cáo thật. Người dùng yêu cầu tiếp tục nghiệm thu tài khoản LINHTX;
chưa chuyển cấu hình Webcake DIEPEDU trong đợt này.

## Triển khai

- CRM image `mrecrm-vps:webhook-20261110b`, backend và webhook worker cùng image.
- Giới hạn Page ID/mã Ads/Team qua file ngoài Git; chỉ LINHTX a660… và DIEPEDU f4ca….
- Worker UID/GID1001:1001 đọc khóa0600; code Python644. RestartCount0, manage.py check đạt.
- DB/cấu hình đã sao lưu trước thay đổi. Không migration/reset. Các lịch chung, reader,
  pull đơn bằng token đăng nhập và tunnel VPS giữ tắt.
- Baseline bản sao: 99 Order, 39 ReportOrder, 45 Inbox. Không có pending hẹn retry cần đóng băng.
- Cấu hình Webcake mới `CRM EDU VPS TEST` chỉ gắn page giả LINHTX; hai liên kết cũ giữ nguyên.

## Kiểm thử kỹ thuật

- PostgreSQL QA riêng: 32 kiểm thử đạt, 13,664 giây. Bao gồm page ngoài phạm vi,
  sai Ads/khóa, file thiếu/hỏng/tắt, quyền bị thu hồi và chống trùng.
- Lượt SQLite ban đầu không dùng làm nghiệm thu đồng thời vì lỗi khóa SQLite;
  đã chạy lại trên PostgreSQL QA, không dùng DB nghiệp vụ.
- Operator file editor: bật/tắt, backup và từ chối version cũ đạt.
- Compose preflight đạt; tổng trần RAM3008MiB, không phải RAM thực đo.
- HTTPS health200; webhook không xác thực401; automation-context từ public404.

## Webcake thật — LINHTX

Đơn giả `QA VPS LINHTX 10-11`, mã nguồn49, page a6605d11-3e17-4887-a620-ef219ded72fa.
Webcake hiển thị đã gửi; gateway ghi POST202 tại 03:43:13 UTC, thời gian gateway0,080giây.
Trace `48416364814ccfd2323dff05d729375c`.

- Inbox `1a3c80da-0510-450e-b8ca-e18d93927ece`, accepted/form_submitted.
- Nhận03:43:13.000673 UTC, xử lý03:43:13.482815 UTC: khoảng0,482giây.
- Employee LINHTX/848a9a45-863a-49ba-927f-b80fb71bb4a9, ngày10/11/2026 giờ Việt Nam.
- 699PHP tiền hàng +80PHP ship; FX398; hàm báo cáo trả310.042VND, đủ giá/ship.
- Order100, ReportOrder40: thêm đúng một bản ghi mỗi loại.
- Phát lại kỹ thuật payload hai lần: duplicate=true, accepted, tổng/count không đổi.
  Đây là replay tới gateway nội bộ; không gọi là Webcake gửi lại thật.
- Replay receipt DIEPEDU cũ cũng không tăng tổng; không thay cho nghiệm thu POST mới DIEPEDU.

Người dùng phản hồi đã nhìn thấy kết quả. Phiên IAB của agent vẫn ở màn hình đăng nhập ERP,
vì vậy chưa đo riêng độ trễ hiển thị hoặc tự xác minh bảng mở sẵn tăng không bấm Làm mới.
Không tuyên bố nghiệm thu đồng bộ giao diện chỉ từ thời gian worker.

## Còn lại

- Nghiệm thu tự cập nhật bảng bằng phiên ERP đã đăng nhập và lượt thử kế tiếp.
- DIEPEDU POST thật tới VPS và provider resend thực tế chưa nghiệm thu đợt này.
- Chưa đo tải100 người hoặc xác nhận cơ chế giao lại của Webcake khi lỗi mạng.

Vận hành/bật tắt page: [VPS thử](../../ops/vps/TEST-2C4G.md).
