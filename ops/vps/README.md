# Gói chuẩn bị VPS ERP/CRM

**10/11/2026:** VPS trống 2 CPU/4 GB chỉ để thử: dùng [cấu hình và các cổng kiểm tra riêng](TEST-2C4G.md).
Không dùng cấu hình máy lớn nguyên trạng; chưa đổi local hoặc URL Webcake thật.

Trạng thái: candidate, chưa đủ điều kiện mở Internet. Không thay đổi local hoặc kích hoạt đồng bộ thứ hai. Không chạy `up` với project `mrerp` và overlay candidate.

**Cập nhật 09/11/2026:** [ADR-0069](../../docs/decisions/0069-native-identity-vps-crm-access.md) đã chốt Django native Identity và phạm vi đọc CRM. Các chốt Identity/cầu nối/frontend được triển khai trong `compose.vps-production.yaml`, áp sau candidate. Dùng [runbook hiện hành](RUNBOOK.md) và [bằng chứng nghiệm thu](../../docs/archive/operations/vps-production-readiness.md). Các mục “còn phải hoàn thiện” và kết quả 07/11 bên dưới là lịch sử của candidate cũ, không phải quyết định hiện hành.

## Thành phần đã chuẩn bị

- Dockerfile backend đóng gói Gunicorn và chờ database, không migration/seed; guard Identity của code vẫn giữ nguyên.
- `compose.vps-candidate.yaml` đặt sau các file Compose hiện hành để giữ mount/config tích hợp, bỏ cổng database/API public, giới hạn backend/worker và log. Scheduler/worker cần profile `cutover`, tunnel cũ không bật mặc định.
- Mẫu đo thực tế và checklist chuyển dữ liệu trong [báo cáo](../../docs/archive/operations/vps-sizing-20261107.md).

Build candidate từ image đã kiểm tra, chỉ với metadata và source trong context; Dockerfile chỉ COPY `ops/vps/serve.py`, không COPY thư mục secret:

```text
docker build -f ops/vps/Dockerfile.backend --build-arg BASE_IMAGE=<ERP-image-digest> -t mrerp-vps-candidate:<release> .
docker build -f ops/vps/Dockerfile.backend --build-arg BASE_IMAGE=<CRM-image-digest> -t mrecrm-vps-candidate:<release> .
```

Base image phải được audit nội dung và chỉ chứa code cần thiết. Không dùng image candidate để restart worker local. Khi duyệt production phải pin image cho mọi worker/scheduler, thay bind mount bằng bản cấu hình trên VPS và cấp project/volume riêng. Không mang build cache, container QA hoặc toàn bộ Docker Desktop sang VPS.

## Các chốt còn phải hoàn thiện

1. Quyết định Identity production và chuyển tài khoản gắn Employee UUID. Không sao chép password mock sang IdP bằng suy luận.
2. Cầu nối xác thực CRM và xác thực dịch vụ production; hiện ERP OIDC và CRM vẫn từ chối production. Cần ADR theo OD-01/11/19/21.
3. Frontend build tĩnh, HTTPS/proxy và static careers middleware: giữ kiểm tra tin còn mở, quyền preview JD và nhận hồ sơ. Không thay Vite bằng nginx tĩnh mà làm mất các kiểm tra này.
4. Biến môi trường domain/cookie/CSRF, TLS Facebook Reader và URL ký liên dịch vụ; cập nhật Webcake endpoint cố định. Không bật polling Webcake đã dừng.
5. Backup ngoài VPS, restore drill và đối chiếu trước mở ghi. Chỉ một nơi chạy lịch và ghi dữ liệu.

Candidate không phải cấu hình triển khai hoàn chỉnh. Profiles chỉ chống chạy nhầm ban đầu, không phải cơ chế dừng các container đã chạy. Khi chuyển phải dừng scheduler/worker nguồn rõ ràng và đối chiếu tác vụ đang dở.

## Kiểm chứng ngày 07/11/2026

- Hai image thử `mrerp-vps-candidate:prepare` và `mrecrm-vps-candidate:prepare` build thành công với Gunicorn 26.2.0. Base lấy từ image local, chưa phải release đã audit/pin cho production.
- `python scripts/check_vps_candidate.py` đạt: mọi mount giữ nguyên; cổng database/API/frontend bị gỡ; worker/scheduler cần profile; mạng Reader không đổi.
- Chạy hai image thử với `--network none`, không mount dữ liệu: guard ERP OIDC local-only và CRM bridge production đều từ chối đúng. Không coi đây là test đăng nhập production thành công.
- Python syntax và docs checker đạt. ERP local vẫn trả HTTP 200 ở API phiên. Không restart dịch vụ local, chạy migration hoặc bật sync mới trong đợt chuẩn bị.
- Dockerfile yêu cầu truyền BASE_IMAGE; build có cảnh báo không có giá trị mặc định. Đây là tham số bắt buộc có chủ ý, không tự chọn base image khác.

## Phương án cần duyệt

[Đề xuất cutover ERP/CRM](../../docs/archive/operations/vps-crm-cutover-proposal.md) ghi rõ xác thực, tài khoản, endpoint, bảo toàn dữ liệu và các cổng nghiệm thu. Đây chưa phải quyết định production đã chốt.
