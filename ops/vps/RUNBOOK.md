# Chuẩn bị và chuyển ERP–CRM lên VPS

Trạng thái nghiệm thu tại [readiness](../../docs/archive/operations/vps-production-readiness.md). Không dùng tài liệu này để tuyên bố đã deploy. Cần Linux x86-64, Docker Compose v2 hỗ trợ !reset, domain/DNS, SSH key và kho restic ngoài VPS. Mục tiêu 8 vCPU/16 GB/160 GB NVMe.

## Chuẩn bị release

1. Build ERP/CRM từ source đã kiểm thử, rồi dùng Dockerfile.backend với BASE_IMAGE trỏ digest vừa build. Frontend: context apps/mrerp/frontend, Dockerfile ops/vps/Dockerfile.frontend. Pin các image release; worker dùng đúng image backend tương ứng. Không chuyển Docker Desktop/build cache.
2. Tạo project mới, ví dụ mrerp-production. Compose theo thứ tự compose.yaml, compose.crm.yaml, compose.webcake-test.yaml, compose.vps-candidate.yaml, compose.vps-production.yaml. Kiểm tra thêm các overlay đang dùng thật (ranking/automation), không tự bỏ cấu hình integration.
3. Khai báo domain, database credentials riêng, SECRET_KEY ít nhất 50 ký tự, Backoffice Team UUID đã kiểm chứng. Không seed tài khoản demo; kiểm kê account thật trước mở truy cập, không vô hiệu hóa tài khoản thật chỉ vì tên đăng nhập cũ có chữ demo. Không đổi hash hoặc UUID tài khoản thật.
4. Dùng scripts/create_crm_bridge_keys.py tạo config-private/crm-session mới. Private key chỉ CRM; ERP chỉ public keys. Không dùng khóa automation hoặc ranking cho session bridge. Các cấu hình Facebook/automation/ranking/Webcake phải được kiểm kê và chuyển qua kênh riêng, không qua Git/image.
5. Proxy chỉ public 80/443; API/database/Redis không publish port. TRUST_PROXY_HEADERS chỉ bật khi backend nằm sau Caddy này; Caddy ghi đè X-Real-IP. Giữ quyền file secret 0600/directory0700. Cài cảnh báo health, disk>80%, backup thất bại và queue bị kẹt trước mở ghi.

## Staging và kiểm thử

Project/volume/database riêng, restore bản sao, chặn egress; credential Facebook/Webcake thật không được mount. Chỉ dùng khóa thử và adapter giả. Không bật profile cutover. Kiểm tra schema/data/media, cookie/CSRF, password reset, khóa/nghỉ việc, Team/Backoffice/CEO, nguồn lỗi và restore. Bài tải native dùng ops/load100/setup_native.py, chỉ chạy được trên qa_erp; account tạo thêm chỉ trong bản sao.

Cache ba API báo cáo đã công bố tối đa15 giây; mỗi request vẫn xác minh phiên/quyền tại ERP. Key phân biệt scope/role/bộ lọc, không dùng chung own-only với Team. Cache lỗi đọc trực tiếp DB. Không gọi Meta khi đọc báo cáo.

## Backup và restore

Cài restic và systemd timer/service trong thư mục này; EnvironmentFile /etc/mrerp/backup.env quyền0600 khai báo project/release/Compose, RESTIC_REPOSITORY và RESTIC_PASSWORD_FILE. Lưu mật khẩu restic ngoài VPS qua kênh riêng. Khởi tạo repository một lần có kiểm tra đích, không tự tạo qua script hằng đêm. Lịch01:00 Việt Nam, 14 bản ngày/8 bản tuần, mã hóa trước truyền.

backup.sh tạo dump nhất quán từng DB, media, private config, checksum và mốc bắt đầu/kết thúc. Hai DB không có giao dịch chung; cần đối soát integration sau restore. Không chạy purge media trong cửa sổ backup; phải kiểm chứng tất cả file được DB tham chiếu có trong bản restore trước nghiệm thu. Không chỉ dựa vào restic check.

Restore vào project trống: chọn snapshot theo mốc, restic restore sang thư mục riêng, kiểm SHA256SUMS, pg_restore đúng database sở hữu và giải nén media/config vào volume tương ứng. Không bật scheduler/webhook trước khi đối chiếu UUID, số đơn, tổng tiền, coverage và file. Đo thời gian thực tế, mục tiêu RPO24h/RTO4h. Không restore đè môi trường đã có ghi mới.

## Cutover thật (đợt triển khai riêng)

1. Chốt cửa sổ chuyển, lập baseline số lượng/tổng theo ngày và snapshot, kiểm backup/restore đã đạt. Cấm khởi chạy scheduler cả hai nơi.
2. Giữ receiver Webcake cũ tiếp nhận bền vững trong lúc chuyển; dừng xử lý/công bố và lịch tạo job nguồn. Chốt dump cuối và watermark receipt. Không giả định Webcake retry khi receiver ngừng.
3. Restore VPS và đối chiếu. Đối soát/replay các receipt mới sau watermark bằng ID nguồn vào receiver mới, chống trùng; chỉ đổi URL Webcake khi receiver mới đã kiểm chứng. Nếu chưa có chuyển tiếp/replay được thử thành công thì không cutover.
4. Dừng worker/beat local rõ ràng, bật profile cutover trên VPS; xác minh chỉ một scheduler, Facebook tiếp checkpoint/tháng hiện tại, Webcake không tăng đơn do replay. Giữ local chỉ đọc để đối chiếu.
5. Rollback app bằng image trước có schema tương thích. Nếu đã ghi đơn mới, xuất/replay phần tăng thêm trước khi đổi nơi ghi; tuyệt đối không đè backup cũ lên đơn mới.

## Rotation

Sinh bộ khóa mới vào thư mục khác. Thêm public key với kid mới ở ERP, kiểm xác thực, chuyển config CRM sang private key mới, chờ quá TTL30 giây cộng request đang dở rồi gỡ public key cũ. Không log token/cookie. Automation và ranking luân chuyển riêng theo mục đích, không thay bằng session key.

Sau nghiệm thu gói này, nhắc lại cherry-picking một người/một ngày; chưa thay thuật toán đó trong đợt VPS.
