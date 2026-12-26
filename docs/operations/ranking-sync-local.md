# Đồng bộ xếp hạng local

[ADR-0049](../decisions/0049-ranking-publication-sync.md) được người dùng duyệt ngày 23/10/2026. Phạm vi này chỉ dành cho stack local MRERP/MRECRM và projection Test Kanban đã có.

## Vận hành

Chạy stack với `docker compose -f compose.yaml -f compose.crm.yaml`. Launcher `start-mrerp.bat` đã dùng hai file này. Cờ `MRERP_RANKING_SYNC_ENABLED=true` trong `.env` bật lịch ERP Beat mỗi 30 giây; mặc định false khi chưa cấu hình. Worker xử lý sự kiện CRM công bố campaign, Sheet hoặc quy tắc CPQC. Không gọi Meta từ luồng xếp hạng.

Worker đọc sự kiện bằng cursor, gộp theo tháng và lưu Ads/Test độc lập. Lỗi một nguồn giữ snapshot trước, thử lại sau 30 giây rồi tăng dần tối đa 5 phút. Lease ngăn các worker xử lý trùng; phiên bản sự kiện ngăn ghi đè kết quả mới. Khi không có sự kiện mới và không có lượt thử lại đến hạn, không truy vấn lại Kanban hoặc tính lại Ads.

Trình duyệt đọc snapshot mỗi 30 giây khi hiện, và khi quay lại cửa sổ. Làm mới đọc nguồn trực tiếp với quyền hiện tại. CRM lỗi không chặn Test hoặc Đổi thưởng. Thiếu nguồn khác với số 0; Team chưa được cấu hình không nhận dữ liệu EDU thay thế.

## Khóa và quyền

Khóa riêng mới ở `config-private/ranking-sync/client/signing.pem`, cấu hình client ở cùng thư mục. Chỉ ERP worker được mount thư mục này. CRM backend chỉ mount `config-private/ranking-sync/server/public.json`. Các file private bị Git bỏ qua, không đóng gói vào image. Worker dùng cấu hình Kanban có sẵn qua mount chỉ đọc riêng.

Yêu cầu ERP → CRM ký Ed25519, tối đa 30 giây, cố định issuer/audience/scope/method/path và SHA256 của body. HTTP chỉ được chấp nhận tại `http://crm-backend:8000` trong mạng Docker local. Không dùng phiên CEO/Leader hoặc credential người dùng. Endpoint này không cấp quyền CRM thường và chỉ trả sự kiện tháng/projection Ads.

Snapshot được đọc qua `GET /api/v1/rewards/ranking-snapshot/`; server kiểm tra account, employment và view_rewards mỗi lần. Endpoint không nhận lệnh sửa dữ liệu.

## Kiểm tra và khôi phục

Kiểm tra Beat có lịch `rewards-ranking-sync`, worker có task `rewards_domain.sync_rankings`. `RankingSyncState.error=false` và hai generation của snapshot bằng generation hiện tại thể hiện đã xử lý sự kiện thành công. Các cờ failed/retry_at thể hiện nguồn đang cần thử lại; không xóa snapshot để xử lý sự cố kết nối.

Trước migration đã sao lưu riêng hai database và thử phục hồi vào PostgreSQL cách ly. Hai migration chỉ thêm bảng sự kiện/state/snapshot; không reset database, không sửa sao, quà hay nguồn CRM. Xem [biên bản kiểm thử](../archive/testing/ranking-sync-qa-20261023.md).

Khi quay lui code, đặt cờ enabled=false, dùng các image trước phát hành được ghi trong manifest local rồi dựng lại dịch vụ với hai file Compose. Giữ các bảng mới và dữ liệu; không tự phục hồi đè database đang sử dụng. Nếu bật lại sau khoảng thời gian chạy code cũ, cần phát lại thông báo cho các kỳ CRM đã công bố trong khoảng đó để bắt kịp.

Lịch lấy Meta 02:00 và tự công bố collection ở trạng thái ready không thuộc thay đổi này. Bất kỳ luồng nào công bố qua các service hiện hành đều ghi sự kiện trong cùng transaction; bắt đầu thu thập, ready hoặc transaction rollback không được coi là công bố thành công.
