# Tỷ giá doanh số và thu gọn Thống kê — local 09/11/2026

Đã bỏ banner liệt kê Webcake và hai dòng thuyết minh cuối bảng. Giữ bảng, phân trang, số liệu và cảnh báo coverage. Một ô PHP → VND dùng Team/tháng đã chọn; CEO/Kế toán sửa, vai trò khác chỉ xem.

22 tests chạy QA SQLite cô lập: sales_fx, webcake_reporting, ads_participation, ranking_sync đều đạt. Bao gồm tỷ giá mặc định, đổi tỷ giá trong QA, ship, tiền nguyên tệ không đổi, CPQC/số đơn giữ nguyên, month/team isolation, invalid rate, stale version, idempotent save, audit/publication và quyền. Frontend tsc/build đạt (cảnh báo bundle size hiện có). check_docs và diff --check đạt.

Đã backup CRM tại config-private/backups/sales-fx-20261109/crm.dump; migration0034 áp dụng. Deploy CRM backend/worker/Beat/webhook worker/frontend; không thay gateway hoặc URL. Kiểm tra UI desktop1440 và mobile hiện ô398, bảng9Ads và không còn banner thừa. Backend system check đạt. Không đổi tỷ giá thật để thử; phép sửa398→400 chỉ thực hiện trong QA.

Job title có trong Hồ sơ nhân sự → Vị trí, HR/CEO quản lý; EDU9Ads4Test theo xác nhận, Phan Anh Thái thuộcAds.
