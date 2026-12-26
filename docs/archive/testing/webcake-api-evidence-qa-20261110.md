# Webcake: cấu hình API và bằng chứng theo page — 10/11/2026

## Kết quả

Đã triển khai lên VPS thử nghiệm hiện có: `https://crm.hdglab1131.online/crm/webcake`.

- Thêm cấu hình cá nhân/Team độc lập với ownership. Giữ khóa cũ và dữ liệu tiền.
- Page hiện API lần gửi gần nhất, thời điểm, lịch sử API; có lọc API/Chưa xác minh.
- PostgreSQL QA cô lập: 203 kiểm thử Webcake đạt. Sau sửa guard replay: 11 kiểm thử cấu hình chạy lại đạt.
- Playwright: 2 kịch bản đạt; tạo mới, lọc observed/unverified, rename/version conflict/delete trên mock, desktop1360/mobile390 không tràn viewport.
- Frontend lint/build đạt; warnings bundle/hook hiện có. OpenAPI validate đạt, docs checker và diff check đạt.
- UI VPS xác nhận nút Thêm cấu hình mở form cá nhân/Team và trang LINHTX có cột API. Không cấp khóa hoặc gửi đơn giả vào dữ liệu thật để kiểm thử.

## Bảo toàn dữ liệu và giới hạn

Backup CRM trước migration0036. Chỉ thêm WebcakeApiConfiguration và WebcakePageApiEvidence; không backfill suy API từ chủ page. Snapshot hash9bảng nghiệp vụ trước/sau deploy giống nhau (`ALL_NINE_TABLES_UNCHANGED`). Inventory giữ14nhân sự,18page,2cấu hình; không xóa CRM-LINHTX/CRM-EDU. Kiểm thử duplicate từ API cá nhân sang Team vẫn một đơn, chỉ cập nhật bằng chứng credential.

18page cũ chưa xác minh, bao gồm5page LINHTX. Lần gửi xác thực tiếp theo tự ghi API; đây là bằng chứng lần gửi, không phải đọc trực tiếp cấu hình hiện tại bên Webcake. Chưa đủ bằng chứng kết luận API cũ không còn dùng. Credential/quyền/secret không được suy từ payload.

Chỉ thay CRM API, Webcake worker và frontend. Giữ nguyên worker/beat/reader Facebook và overlay production. Source deploy lấy từ image đang chạy, chỉ chèn route mới; không mang route báo cáo sản phẩm chưa triển khai từ workspace lên VPS.

## Bằng chứng local

Log tại `tmp/webcake-api-evidence`: postgres-tests.log, recheck.log, e2e.log, schema.log, lint.log, frontend-build.log, remote-build.log, deploy.log. Screenshot QA tại `apps/mrerp/frontend/.impeccable/review/webcake-api-evidence-{1360,390}.png`. Artifacts vận hành nằm ngoài Git; không có khóa trong tài liệu.
