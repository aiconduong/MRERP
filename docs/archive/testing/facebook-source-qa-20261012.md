# Dữ liệu nguồn Facebook — kiểm thử local 12/10/2026

Phạm vi: [ADR-0032](../../decisions/0032-facebook-source-local.md). Đã hiện thực và cập nhật local; **chưa nghiệm thu luồng Meta thật qua app** vì chưa nhập token server. Không dùng token đã gửi trong chat. **Chưa đối chiếu số tiền thực tế**.

## Đã kiểm chứng

| Hạng mục | Kết quả |
|---|---|
| CRM backend regression trên PostgreSQL 16 riêng, không kết nối DB đang dùng | 72 tests đạt, gồm 22 tests Facebook |
| Meta client bằng transport giả | GET/Bearer header, URL cố định, không redirect, cursor nhiều trang/lặp, token/quyền không retry, giới hạn 3 lần và Retry-After |
| Snapshot/worker | Rỗng 0 dòng khác dòng spend 0; USD/VND, Decimal; timezone metadata; trùng không cộng; lỗi giữa trang không công bố; snapshot cũ giữ nguyên; quá hạn/worker dở dang bị fail |
| Cạnh tranh PostgreSQL | Hai POST cùng lúc trả cùng UUID, chỉ một dispatch |
| Phân quyền | CEO; Kế toán/Leader/Ads bị từ chối cả UUID; bridge từ chối thiếu phiên/ERP denial; POST chuyển CSRF sang ERP; role trong body không cấp quyền |
| Playwright nguồn Facebook với API giả | 4 tests đạt: chọn tài khoản/kỳ, gửi yêu cầu, empty, reload/history, mobile không tràn trang, 50 dòng/trang, bàn phím, lỗi không 0, deep link Ads bị chặn |
| Hồi quy bảng Ads đã chốt | 5 tests đạt, bao gồm toàn kỳ 30/31 ngày và full-width |
| Frontend | TypeScript/build đạt; lint exit 0, còn warnings (gồm set-state-in-effect và các file dist QA cũ); không tuyên bố lint sạch warning |
| OpenAPI / migration drift | Schema validate/fail-on-warn đạt; không có migration thiếu |
| Docs / diff | Docs checker đạt; git diff --check đạt (có cảnh báo CRLF/LF) |

SQLite regression ban đầu có 2 lỗi Decimal ở test nghiệp vụ cũ và bỏ qua test row lock; đã chạy lại **toàn bộ trên PostgreSQL**, tất cả đạt. Không sửa dữ liệu hay tính tiền để làm SQLite vượt qua.

## Local đã cập nhật

- Backup database trước migration: `backups/facebook-source-20261012/crm.dump`, pg_restore --list đọc được archive. Chưa thực hiện restore drill trong đợt này.
- Migration bổ sung `0004_facebook_source` đã áp dụng. Không seed dữ liệu giả vào CRM đang dùng.
- Đã build/recreate riêng CRM backend, CRM worker và frontend. Không đổi password/persona, không chạy pilot hay deploy công khai.
- Worker đang online, xác nhận đăng ký task `crm_domain.collect_facebook`.
- Trang `http://localhost:4173/crm/ads?tab=facebook` mở bằng phiên CEO hiện có, hiển thị **Chưa cấu hình token**. Các bảng nghiệp vụ giữ luồng riêng.
- Ảnh QA desktop/mobile: `.impeccable/review/facebook-source-desktop.png`, `.impeccable/review/facebook-source-mobile.png` (dữ liệu giả trong browser, không phải bằng chứng Meta thật).

## Chưa kiểm chứng / bước nghiệm thu tiếp

Nhập token qua launcher local → CEO kiểm tra kết nối → chọn tài khoản cá nhân được phép → lấy 7 ngày → chờ complete → kiểm tra empty 0 và reload lịch sử. Đây là gate còn thiếu; test giả không thay thế bằng chứng app → backend → queue/worker → Meta thật. Chưa chạy phép đo tải nhiều phiên, chưa đối chiếu tài khoản có phát sinh. Không cần chạy quảng cáo để nghiệm thu luồng rỗng.

Khóa/nghỉ việc/thu hồi grant tiếp tục do ERP bridge hiện hành quyết định mỗi request. Test mới kiểm tra CRM tuân theo ERP denial; không tuyên bố đã chạy lại toàn bộ E2E lifecycle ERP trong đợt này.


## Bổ sung UI nhập token trực tiếp — 12/10/2026

Theo yêu cầu mới: nút Hướng dẫn xổ 5 bước có link Meta, textarea hiện rõ token đang nhập, lưu bằng POST CEO/CSRF rồi xóa ô. Backend ghi atomic file secret (backend ghi, worker đọc), không API trả lại token. 24 tests Facebook chạy SQLite: 23 đạt, 1 concurrency PostgreSQL bỏ qua (đã chạy PostgreSQL ở đợt trước); thêm kiểm tra ghi/thay thế, lỗi ghi giữ token cũ, redaction, role/identity denied. 5 Playwright tests đạt, TypeScript/build/schema/docs/diff đạt; lint warning set-state-in-effect còn tồn tại. Đã xem ảnh desktop/mobile, cập nhật backend/frontend local và thử quyền ghi bằng file tạm riêng, không sửa token hiện có. Chưa nhập hoặc gửi token thật sang Meta trong thay đổi này.


## Chốt quyền token — 12/10/2026

Đã áp dụng allow-list ads_read + public_profile (ads_read bắt buộc), kiểm tra trước lưu và trước đọc account/Insights ở backend/worker. Chặn tham số HTTP override và quyền lạ. Ngừng launcher ghi token trực tiếp. Chạy 29 tests Facebook: 28 đạt, 1 PostgreSQL concurrency bỏ qua; TypeScript/build, docs và diff đạt. Kiểm tra token đang lưu bằng GET me/permissions sau cập nhật local trả unsafe_permissions; không gọi Insights trong phép kiểm tra này. Không thay đổi quyền hay thu hồi token trên Meta. Token admin vẫn trên máy; cách ly khỏi Codex chưa thực hiện và không được coi là đảm bảo an toàn chỉ bằng chốt trong code.
