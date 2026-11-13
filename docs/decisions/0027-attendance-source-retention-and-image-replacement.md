# ADR-0027: Giữ file bảng công ba tháng và khôi phục thay ảnh

- Status: `Accepted`
- Date: `2026-10-06`
- Deciders: Người sở hữu sản phẩm MRERP
- Approval record: Người dùng chọn “3 tháng gần nhất” và yêu cầu HR được sửa/thay ảnh bảng công hiện tại, kể cả ảnh tháng cũ bị mất nút sau ADR-0026.
- Supplements: ADR-0023/0025/0026; giải quyết phần retention file nguồn của OD-13.

## Decision

`leave_domain` giữ ảnh PNG/JPG và Excel nguồn của publication trong ba tháng lịch kể từ thời điểm đăng. Thời hạn của draft tính từ lúc tạo; khi phát hành bắt đầu thời hạn từ ngày đăng. Ngày tương ứng không tồn tại ở tháng đích được lấy ngày cuối tháng. Đây là cửa sổ liên tục theo thời gian, không phải quý Q1–Q4 hay 90 ngày cố định.

File hết hạn không được tải/xem qua API ngay khi đến hạn. Worker hiện hữu dọn nguồn và cache xem file hàng ngày, tối đa 500 publication mỗi lượt; command có dry-run để kiểm tra trước. Chỉ dọn file trong namespace attendance-team và không xóa nguồn còn được publication chưa hết hạn dùng chung. Bản ghi publication/version, metadata lịch sử, mapping, AttendanceImport, AttendanceRecord và monthly_grid được giữ. Không xóa số công, không dọn file CV/tài liệu hoặc tự sửa backup. Đợt cập nhật local phải backup DB/media và xem báo cáo dry-run trước khi chạy dọn.

Giao diện ghi thời hạn file gốc. Khi hết hạn, ảnh/Excel nguồn hiển thị thông báo thay vì ảnh lỗi hoặc link hỏng; số công tháng đã nhập vẫn xem được. Lịch sử cho biết bản có file hết hạn. Không thể dựng lại ảnh tuần từ số công vì ảnh chưa được OCR. Thời hạn snapshot công và backup vẫn chưa quyết định.

HR có Thay ảnh trên mọi bản ảnh mới nhất mình được phép quản lý, bao gồm ảnh cũ tại Cả tháng. Thay ảnh giữ Team/tháng/kỳ và tạo version mới; không sửa bytes bản cũ. Preview private, hủy không thay bản đang đăng. API nhận replaces_uuid và kiểm bản nguồn đã phát hành, là ảnh, đúng Team/tháng/kỳ và vẫn mới nhất. Bản cũ/stale hoặc khác phạm vi bị chặn. Ngoại lệ ảnh Cả tháng chỉ áp dụng luồng thay ảnh hợp lệ; nhập mới Cả tháng vẫn nhận XLSX theo ADR-0026. Leader/Staff không có quyền thay.

Luồng Excel toàn công ty ở một lần nhập vẫn là đề xuất riêng; xác nhận retention không tự chấp nhận thay ownership, scope hoặc quy trình nhập.

## Migration và kiểm chứng

Thêm file_deleted_at nullable, giữ metadata/file/version có sẵn. Không seed lại dữ liệu. Rollback ứng dụng giữ schema; file đã dọn chỉ khôi phục từ backup DB/media cùng mốc, không reverse migration để giả vờ phục hồi. Kiểm cutoff tháng nhuận/cuối tháng, idempotency, file/cache thực sự được dọn trong namespace đúng, shared reference và số công/lịch sử còn nguyên. Test permission/redaction/account/employment/out-of-Team, expired API 410, stale replacement và các luồng UI legacy month/weekly/monthly expired ở desktop/mobile.
