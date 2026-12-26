# QA nguồn Sheet — 13/10/2026

**Trạng thái:** đã hiện thực và kiểm thử local, chờ người dùng nghiệm thu dữ liệu thực tế.

- PostgreSQL QA riêng: 88 tests CRM pass, gồm 8 tests Sheet và bài cạnh tranh 2 xác nhận + 8 phiên đọc, mỗi phiên đọc 10 lần. Transaction rollback, giữ phiên bản nguyên vẹn, thay thế kỳ chồng nhau, retry, Decimal và retention đã kiểm.
- 7 tests cầu nối quyền ERP pass: phiên, grant, trạng thái tài khoản/employment và CSRF.
- 8 E2E CRM pass, gồm dán/ánh xạ/preview/xác nhận, thay thế, lịch sử/reload, CSRF, 31 ngày, toàn màn hình và mobile. Hai test CRM cũ được cập nhật selector từ layout đã bỏ (`.metrics`, `Theo nhân sự`) sang bảng Ads hiện hành; không bỏ assertion số liệu.
- Frontend build pass; lint không có lỗi, còn cảnh báo setState-in-effect hiện hữu và bundle trên 500KB.
- SQLite hồi quy có 2 lỗi Decimal rất lớn ở module cũ và 6 test PostgreSQL bị skip; không coi lần chạy SQLite là bằng chứng hồi quy đạt. PostgreSQL chạy lại đầy đủ đạt.
- Migration drift: không có thay đổi ngoài migration bổ sung. OpenAPI được sinh và validate.
- Fixture chỉ trong QA; dữ liệu local thật không được seed. Local CRM đã backup trước migrate; không đổi tài khoản hoặc mật khẩu, không gọi Meta/Google, không push/deploy công khai.

## Phần còn cần nghiệm thu

Chưa nhập dữ liệu Sheet thật vào local, chưa đối chiếu một kỳ đã được Kế toán chốt. Giá trị copy được coi là giá trị nhập, không đảm bảo khôi phục phần thập phân Sheet đã ẩn. Người nhập phải xác nhận phạm vi đủ Team/ngày; app không tự chứng minh nguồn đã đủ hoặc đã chống trùng đúng nghiệp vụ.

Hướng dẫn: [Nhập số liệu Sheet](../../operations/crm-sheet-metrics.md).


## Nâng cấp nhập theo nhân sự

Đã triển khai local: chọn nhân sự ERP, file XLSX/CSV/TSV hai cột hoặc dán; nhập độc lập CPQC và đơn. Giữ luồng Team cũ. Nhập chi phí trước giữ đơn/doanh số null; nhập lại không đổi nguồn còn lại hoặc người khác; báo cáo sau nhập lọc đúng người.

- PostgreSQL QA: 100 CRM tests và 7 ERP bridge tests đạt, bao gồm các ca mới partial-source, wrong Employee/Team, chuyển Team sau preview, conflict, giữ bản nhập Team cũ, multipart XLSX/CSV, formula/extra-column rejection. Số ca gồm hồi quy kế thừa lớp test Sheet.
- CRM browser: 9 E2E đạt. Sau chỉnh phần hiển thị file đã chọn, 2 E2E Sheet chạy lại đạt (14,2 giây). Đã xem ảnh desktop/mobile. Lượt đầu dùng frontend QA cũ bị timeout; cập nhật container QA rồi chạy lại thành công.
- Frontend build đạt; lint không lỗi (còn warnings hiện hữu). OpenAPI validate, migration drift (không migration mới), docs checker và diff check đạt.
- Backup trước cập nhật local: `tmp/backups/crm-before-person-sheet-20261013-142729.dump`. Cập nhật backend/worker/beat/frontend CRM local; không seed/đổi tài khoản, không gọi Meta/Sheet, không push/deploy.
- File phải theo mẫu, không tự đoán cấu trúc workbook thật. Chưa đối chiếu file chi phí thật của một nhân sự; chờ người dùng nghiệm thu.


## Chọn người ngay trong bảng

Bấm tên mở dropdown ERP theo Team/quyền; chọn người áp dụng bộ lọc đọc, giữ nguồn/kỳ, URL/reload/Back. Không thay UUID của dữ liệu đã nhập. E2E Sheet 3/3 đạt, gồm kiểm không gửi mutation khi đổi người; build/lint (warning effect hiện hữu), docs và diff check đạt. Đã kiểm ảnh desktop/mobile và cập nhật frontend local 4173.


## Khôi phục bảng Team cố định

Theo phản hồi mới: bỏ chọn người tại dòng; tên là nhãn cố định. Nguồn Sheet trả đủ roster ERP kể cả chưa công bố, ghép số bằng Team/Employee/ngày; thiếu giữ null. Mặc định Tất cả nhân sự, sau nhập mở Team. PostgreSQL: 101 CRM + 7 bridge đạt. 9 E2E hồi quy đạt; E2E Team mới ban đầu dùng tên trùng gây lỗi selector, đổi sang mã ERP duy nhất rồi đạt. Đã kiểm desktop/mobile, đổi Team/reload/Back và giá trị đúng người. Build/lint (warnings hiện hữu), docs/diff và migration drift đạt; không migration/dữ liệu mới, đã cập nhật dịch vụ local.
