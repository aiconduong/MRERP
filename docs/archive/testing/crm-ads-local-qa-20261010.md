# Bảng Ads gộp local — 10/10/2026

## Phạm vi

Triển khai mockup gộp đã duyệt vào CRM `/crm/reports?tab=sales`. Frontend sử dụng `groups.employee_date` hiện hữu, không đổi backend, database, quyền hoặc dữ liệu. Chỉ rebuild service frontend của Compose debug; không tác động pilot/Tunnel riêng. Nghiệm thu sản phẩm vẫn chờ người dùng.

## Kết quả

- 12/12 E2E đạt: `crm-report-table.spec.ts` (9) và `crm-ads-ledger.spec.ts` (3), dùng API fixture giả trong browser, không seed database. Gồm filter/history/reload, tổng kỳ/phân trang, ba view cũ, chi phí chung, màu 30/33/33,01%, null/0, 31 ngày, Ads không có nút đơn của đồng nghiệp, fullscreen/Escape, mobile không tràn trang.
- TypeScript đạt. Vite build ra thư mục QA riêng đạt; có cảnh báo bundle lớn hơn 500 kB hiện hữu. Lint các file sửa không có lỗi; hai cảnh báo set-state-in-effect ở logic tải/filter hiện có.
- Docs checker và `git diff --check` đạt sau kiểm tra. Lần chạy E2E từ sai thư mục làm lỗi đường dẫn ảnh; đã chạy lại đúng thư mục frontend và đạt đủ 12 bài, không bỏ test.
- Hình ảnh QA (dữ liệu giả qua fixture) ở `.impeccable/review/crm-ads-local-1010/`: desktop 1440, user 1625, mobile 390 và fullscreen. Impeccable reviewer: `ship` trong phạm vi giao diện; không thay nghiệm thu nghiệp vụ.
- Smoke trực tiếp sau reset được duyệt: đăng nhập `ceo.demo` thành công tại `localhost:4173`, CRM xác minh quyền và hiển thị 7 nhóm từ dữ liệu đang có. Chuyển cửa sổ 01–03/10 sang 04–06/10 giữ nguyên tổng kỳ. Không tạo hoặc nhập dữ liệu. Tab local được giữ để người dùng thử.

## Sửa sau phản hồi giao diện 10/10

Ảnh người dùng bác bỏ chất lượng bản bàn giao đầu: cột ngày giãn rộng, nút tỷ lệ căn giữa và mất màu nhận diện Tổng kỳ. Đã sửa chiều rộng ngày cố định 118 px (kể cả kỳ ngắn/toàn màn hình), căn tỷ lệ cùng trục phải với số tiền, khôi phục Tổng kỳ vàng, giảm bộ rộng cột mobile và cho nhãn dài xuống dòng. Không thay dữ liệu để che ô thiếu. Review lại bằng ảnh người dùng và ảnh trực tiếp CRM thật; ba lỗi chính resolved, nhãn mobile được sửa theo lượt review tiếp theo. Bốn E2E bảng gộp đạt, có hồi quy kỳ 5 ngày ở fullscreen 1920 px và header/tổng cộng khi cuộn. Ảnh ở `.impeccable/review/crm-ads-local-repair-1010/`; trạng thái nghiệm thu vẫn chờ người dùng.

## Sửa khung báo cáo sau phản hồi tiếp theo 10/10

Ảnh tiếp theo chỉ ra thanh điều khiển và phân trang vẫn rộng hơn bảng, còn cột trống dành cho nút Bộ lọc và thanh cuộn ngang thừa. Đã đưa tiêu đề, bộ lọc mở rộng, điều khiển ngày, bảng và phân trang vào cùng một khung; bỏ cột riêng của nút Bộ lọc. Bộ lọc nằm trong khung cả khi toàn màn hình, bố trí bốn cột desktop/hai cột mobile. Chiều rộng khung theo số ngày thực tế, có khoảng dành cho thanh cuộn dọc.

Kiểm tra trực tiếp dữ liệu local ở viewport 1625 px: tiêu đề, điều khiển ngày, bảng và chân bảng đều có x=176, rộng 1006 px; vùng bảng clientWidth=scrollWidth=994 px, không cuộn ngang thừa với kỳ 5 ngày. Mobile 390 px không tràn trang; bảng dài vẫn cuộn bên trong. 13/13 E2E đạt (4 bảng gộp + 9 báo cáo hiện hữu), TypeScript/build đạt, lint không có lỗi và còn cảnh báo set-state-in-effect hiện hữu. Reviewer PASS trong phạm vi sửa bố cục qua ảnh toàn khung desktop, mở bộ lọc, fullscreen và mobile ở `.impeccable/review/crm-ads-frame-1010/`. Đã rebuild riêng frontend local. Nghiệm thu sản phẩm vẫn chờ người dùng.

## Giới hạn còn lại

Ngưỡng màu suy từ ảnh Sheet, không có công thức gốc để xác minh; chỉ hỗ trợ quan sát. Doanh thu đơn là giá trị đơn, không phải tiền nhận. Chưa kiểm thử tải lại backend vì đợt này không thay API/query; kết quả này không tuyên bố production readiness. Dữ liệu thiếu giữ dấu — và chi phí chung riêng.

## Truy cập debug

Các tài khoản demo còn active; không có `ceo.pilot` trên database debug. Mật khẩu của demo Cloudflare không khớp database debug. Theo xác nhận trực tiếp của người dùng, chỉ đặt lại `ceo.demo`, lưu credential trong `docs/tai-khoan-debug.local.txt` đã được Git ignore. Không ghi credential vào báo cáo hoặc fixture; không thay quyền, nhân sự hoặc mật khẩu tài khoản khác.


## Khôi phục mockup theo phản hồi cuối 10/10

Người dùng từ chối bản khung bị co và toàn kỳ chỉ còn ngày có dữ liệu. Kết quả PASS của lượt trước không phải bằng chứng đáp ứng mockup. Đã khôi phục toolbar kỳ/Team/nhân sự/mật độ/toàn màn hình, range bar và khung toàn chiều rộng. Mặc định đủ ngày của kỳ; nếu chưa có giới hạn thì dùng trọn tháng hiện tại theo giờ Việt Nam và gửi cùng giới hạn tới API. Bỏ suy luận trục ngày từ các record trả về. Khoảng 3/7 ngày là tùy chọn phụ; tổng kỳ không đổi khi chuyển cửa sổ. Kỳ 30 ngày và tháng 10 đầy đủ 31 ngày đều được giữ, kể cả ngày thiếu dữ liệu.

14/14 E2E báo cáo đạt, gồm hồi quy dữ liệu chỉ có ba ngày nhưng bảng vẫn đủ tháng; chọn kỳ 30 ngày, tháng 11, reload/Back, scope Ads, tỷ lệ, tổng kỳ và fullscreen/mobile. Sau điều chỉnh chiều cao cuối, chạy lại năm bài bảng gộp đạt. TypeScript và Vite QA build đạt; cảnh báo bundle >500 kB hiện hữu. Oxlint không lỗi, còn hai cảnh báo set-state-in-effect ở logic đồng bộ/load hiện hữu. Lần thử chạy ESLint không thực hiện được vì repo dùng Oxlint; đã chạy đúng công cụ sau đó.

Đối chiếu trực tiếp mockup và CRM thật: khung 30 ngày ở viewport 1100×850 có đáy tại 831,6 px, trang không tràn ngang. Toàn màn hình cuộn đến 30/10 vẫn giữ cột nhân sự/chỉ số/tổng; ngày chưa có chi phí giữ —. Ảnh desktop, mobile, fullscreen và ngày cuối tại `.impeccable/review/crm-ads-mockup-restore-1010/`. Chỉ rebuild frontend debug; không thay DB/backend/quyền hay seed. Chờ người dùng kiểm tra bản local, không tuyên bố đã nghiệm thu.
