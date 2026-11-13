# ADR-0059 — Lịch Facebook mỗi 30 phút trên local

- Status: `Accepted`
- Date: `2026-11-02`
- Approval: Người dùng duyệt kế hoạch interval local và bật EDU sau kiểm thử; các lịch tắt khác giữ nguyên.

Mở rộng ADR-0055 với mode interval (30 phút) và daily. Request lịch cũ giữ daily, giờ Việt Nam. Interval bật chạy ngay, lấy hôm qua/hôm nay. Một đợt mở mỗi connection; không xếp hàng từng mốc bỏ lỡ. Nếu lượt kéo dài quá mốc kế tiếp, sau công bố đợi 30 phút trước lượt recent mới; nếu hoàn tất sớm giữ mốc 30 phút từ lúc bắt đầu. Không cam kết Meta trả đủ trong 30 phút.

Giữa các lượt recent, tìm coverage thiếu trên các account được phép trong tháng trước và tháng hiện tại, trước hôm qua, lấy từng khoảng liên tiếp tối đa 7 ngày. Ngày có coverage kể cả zero không bị coi thiếu. Khởi động lại giữ checkpoint; paused/blocked không tự resume. Lượt manual mở chặn lượt schedule. Giữ hạn mức, cooldown, revision, nhận diện mã nguồn và CPQC policy hiện hành; không sao chép credential hoặc API token sang frontend. Không áp cứng bộ lọc VIT hay kéo dài tỷ giá tháng cũ sang tháng mới.

Công bố tự động dùng context ERP mới và transaction/outbox hiện hành. Chỉ thành công sau publication; ghi last_success_at riêng last_fetched_at (thời điểm cũ nhất trong các account của đợt để không che snapshot cũ). Ads/Test nhận notification theo cơ chế hiện hành, không thay nguồn doanh số hoặc Test.

GET reports/freshness kiểm scope Team/account, trả fingerprint coverage/policy/phiên bản giá đơn, metadata lịch và ngày coverage đủ các account trong kỳ, không trả khách hàng. UI poll 30 giây khi trang visible và khi focus, chỉ tải report khi fingerprint thay đổi; lỗi giữ bảng và báo không kiểm tra được cập nhật. POST campaigns/schedule thêm mode, time bắt buộc cho daily, version và quyền CEO/Leader giữ nguyên.

Migration 0019 bổ sung, mặc định daily và giữ enabled cũ. Sao lưu trước chạy. Cập nhật backend/worker/beat/frontend đồng bộ; restart unless-stopped cho các dependency local để không chỉ worker khởi động khi Docker mở lại. Không tự bật Docker khi Windows khởi động, không deploy VPS. Rollback về image before-interval-20261102, tắt lịch interval trước, giữ schema/dữ liệu.

Bổ sung duyệt cùng ngày: bật lịch EDU dù trước đó đang tắt; tiếp tục policy tháng 10 cho tháng 11 (all_recognized, 126 tài khoản USD, 26.250 VND/USD), qua preview/commit và audit. Không tự gia hạn các tháng sau.

Bổ sung duyệt 02/11/2026: người dùng yêu cầu hoàn tất tháng 10 và sửa các mã nguồn còn thiếu. Migration 0020 thêm priority_from/priority_to cho backfill vận hành có audit, không có HTTP endpoint mới. Priority tìm khoảng coverage thiếu tối đa 7 ngày trước lượt recent kế tiếp; không xóa hoặc thay kỳ của collection đang mở. Hết khoảng thiếu tự xóa priority. Alias xác nhận chỉ sửa lịch sử chưa có owner và không xung đột; snapshot thay thế qua restore_missing giữ số tiền/ngày lấy và phát outbox. Campaign của người đã nghỉ chưa đủ danh tính không tự gán sang người đang làm.

Bổ sung ưu tiên ngay: người dùng tiếp tục yêu cầu sửa dữ liệu thiếu 27–31/10. Migration 0021 lưu deferred_collection. Công cụ vận hành chỉ giữ lại collection đã pause, hết lease và không có request running; job ready chuyển held nhưng giữ nguyên payload/checkpoint. Collection deferred không chiếm khóa một đợt đang mở. Khi priority hết thiếu, xác minh context/revision/account scope rồi phục hồi held→ready và tiếp tục collection cũ. Không tự phục hồi pause thông thường. Tất cả thao tác có audit, backup trước migration.

## Điều chỉnh được người dùng duyệt 04/11/2026

Quy định lấy tháng trước ở trên đã được thay thế: chỉ lấy tháng hiện tại theo Asia/Ho_Chi_Minh, dừng mọi lượt kỳ cũ, giữ lịch sử chỉ đọc. Xem [yêu cầu CRM](../product/crm-requirements.md) và [contract](../architecture/facebook-campaigns-contract.md). Không đổi tần suất, throttle hoặc công thức CPQC.
