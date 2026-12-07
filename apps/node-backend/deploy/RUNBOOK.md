# Ngày đổi sang Node (ADR-0143)

Nháp, chưa chạy trên prod. Mỗi bước chạy trên VPS cần người dùng duyệt; bước lên prod cần câu duyệt "Đưa lên VPS". Trước và sau mỗi bước, báo S1 và S3.

Giờ ghi theo mốc **T** (giờ bắt đầu). Nên chọn buổi tối, khi ít đơn, để phần tải lại xong trước sáng hôm sau.

## Trước ngày đổi

| Việc | Ai | Điều kiện đạt |
|---|---|---|
| Chỗ đặt CSDL mới: đã chốt 07/12/2026 "CSDL mới, cùng chỗ" (`mrerp_node`, `mrecrm_node` trong container Postgres prod) | Người dùng | Đã ghi ở ADR-0143 và README |
| Nháp tải lại tháng 12 xong, số Team × ngày khớp prod và Sheet (chênh lệch có lý do) | S1 | S1 báo đạt |
| Nháp chạy ít nhất 1 ngày, log worker không có lỗi lạ, mã Ads không bị gỡ/gắn lặp | S2 | Như mục "Điểm kiểm tra" bên dưới |
| Image cuối build từ đúng commit đã duyệt (có bản sửa `for_page`) | S2 | `./deploy/build-final.sh` in `NODE_VPS_IMAGE=...` và file băm mã |
| Code đã commit, CI xanh | Người dùng nói "Commit"/"push" | |
| Báo Leader: giờ đổi, đăng nhập lại bằng mật khẩu cũ, số tháng 12 thiếu vài giờ | Người dùng | |

## Trong ngày đổi

| Giờ | Bước | Ghi chú |
|---|---|---|
| T−0:15 | `OUT=/home/admin/cutover-YYYYMMDD ./deploy/snapshot.sh`: số đơn và doanh số theo Team × ngày × state, CPQC Facebook/Google, đơn nguồn theo nền tảng, nhân sự, mã Ads; chỗ gắn cert cấu hình Facebook | Chỉ đọc. Không ghi đè snapshot đã có |
| T+0:00 | Sao lưu `pg_dump` cả ERP và CRM vào thư mục sao lưu có ngày | Giữ lâu dài để tra cứu (ADR-0143). Không xóa |
| T+0:10 | Dừng Celery worker/beat CRM, các worker Python, backend và crm-backend | Không dừng Postgres, Redis, edge. **Không xóa volume `webcake_buffer_spool`.** Từ đây app không vào được |
| T+0:15 | Trong container Postgres ERP: `CREATE DATABASE mrerp_node OWNER mrerp`, nạp `schema/erp.sql` và `schema/erp-reference.sql`. Trong container Postgres CRM: `CREATE DATABASE mrecrm_node OWNER mrecrm`, nạp `schema/crm.sql` | Chỉ tạo mới, không đụng `mrerp`, `mrecrm`. Nạp bằng `psql` của chính user đó |
| T+0:20 | `tools/fresh-start/copy.sh` với `SRC_ERP=<db ERP>:mrerp:mrerp DST_ERP=<db ERP>:mrerp_node:mrerp`, `SRC_CRM=<db CRM>:mrecrm:mrecrm DST_CRM=<db CRM>:mrecrm_node:mrecrm` (nhân sự, Team, cài đặt ERP, cấu hình CRM; mật khẩu giữ nguyên, `PASSWORD_MODE=keep` mặc định) | `copy.sh` dừng nếu đích không trống hoặc nguồn trùng đích. Đọc bảng số dòng nó in ra |
| T+0:30 | `docker compose -p mrerp-prod --env-file deploy.env <19 file prod theo nhãn config_files của backend> -f compose.node.yaml --profile google-sync --profile webcake-history --profile webhook-test up -d` (thiếu profile thì 3 worker không lên) | Trước đó chạy `docker compose ... config` xem các container Node có `POSTGRES_DB=mrerp_node`, `CRM_DB_NAME=mrecrm_node` |
| T+0:35 | Kiểm nhanh: healthz, đăng nhập, log crm-beat | Mục "Điểm kiểm tra" 1–3. Hỏng thì quay lui ngay |
| T+0:40 | Mở lại cho người dùng | ERP dùng được ngay. Số CRM tháng 12 còn thiếu, xem bảng dưới |
| T+0:40 → T+2:10 | POS đọc lại 5 shop từ 01/12 (khoảng 1,5 giờ) | Đơn vào hộp đến |
| T+0:40 → khoảng T+3:00 | Worker xử lý hộp đến khoảng 16.600 mục | Image cuối phải có bản sửa `for_page` của S1; thiếu bản này thì mất tới khoảng T+6:00. Chạy song song với POS; đơn hủy đi trước |
| T+0:40 → vài giờ | Facebook tự bù tháng 12 (`history_audit`, 4 tài khoản mỗi lượt), Google tự bù từ ngày 1 theo khung giờ | Google dùng chung hạn mức với nhau, hay báo rate_limit, vẫn đọc tiếp |
| Mỗi 10 phút | Sheet và danh sách đen đọc lại | |
| T+0:35, rồi mỗi 30 phút | `OUT=... ./deploy/check.sh` | In 8 điểm và phần trăm đã tải lại; hết ✗ và % gần 100 là xong |

Dự kiến số đơn CRM tháng 12 đủ sau **khoảng 3 giờ**. Chi phí Facebook/Google có thể lâu hơn.

## Màn hình thiếu số trong lúc chờ

| Màn | Thiếu gì |
|---|---|
| CRM Báo cáo chi phí (Cũ / Mới) | Doanh số, số đơn, CPQC tháng 12 tăng dần tới khi tải xong |
| CRM Quảng cáo, bảng CPQC | Chi phí tháng 12 tới khi Facebook/Google bù xong; dòng nhập tay vẫn có |
| CRM Quản lý đơn hàng | Đơn tháng 12 hiện dần |
| CRM tab Sheet của Team | Báo lệch nhiều cho tới khi đơn tải xong; đừng sửa theo nó lúc này |
| ERP Bảng tin: Top doanh số; Đổi thưởng: Bảng xếp hạng; KPI | Đọc từ CRM nên thấp hoặc trống. Cache 10 phút |
| ERP Nghỉ phép, Chấm công, Yêu cầu chính thức, Bảng tin, Sao, Tuyển dụng, Task | Trống **vĩnh viễn** theo ADR-0143, không phải lỗi |
| CRM trước tháng 12 | Không còn trên app; tra CSDL cũ |

## Điểm kiểm tra sau đổi bản

`deploy/check.sh` kiểm đủ 8 điểm dưới đây.

1. **Healthz:** ERP `/api/v1/auth/session/` và CRM `/healthz/` trả 200; frontend mở được; mọi người đăng nhập được bằng mật khẩu cũ (người dùng tự thử tài khoản của mình).
2. **Container:** đủ 12 container Node đang chạy, RAM dưới giới hạn prod (`docker stats`). crm-worker dưới 384m.
3. **crm-beat:** log chỉ có 2 lịch `crm-continue-insights`, `crm-daily-schedules`.
4. **Log worker:** `docker logs --since 1h <container> 2>&1 | grep -iE "error|fail|exception"`. Chỉ chấp nhận `google_sync_failed rate_limit`; lỗi khác thì báo S1.
5. **Hộp đến:** số mục `pending` giảm đều; `excluded` chủ yếu `pos_canceled`.
6. **Số đơn:** khi hộp đến hết, số đơn và doanh số Team × ngày so với bản ghi T−0:15. Chênh lệch chấp nhận được khi do trạng thái đơn mới nhất (ADR-0143); chênh lớn ở một Team thì báo S1.
7. **Mã Ads:** log `erp_ads_codes.synced` không gỡ rồi gắn lại cùng mã nhiều lần; số mã Ads bằng bản ghi T−0:15.
8. **Chỉ đọc nguồn:** không có lời gọi ghi tới Facebook/BM, POS, Webcake, Sheet (ADR-0115); cert `facebook-config-tls` chỉ gắn vào đúng container như prod.

## Khi nào quay lui

Quay lui (xem [README](README.md), mục "Quay lui về Django") nếu trong 1 giờ đầu:
- healthz không lên, hoặc không đăng nhập được;
- worker lỗi liên tục ngoài rate_limit Google;
- RAM vượt giới hạn, container bị khởi động lại liên tục.

Sau khi mọi người đã nhập dữ liệu trên Node, quay lui sẽ làm mất phần đó. Khi ấy nên sửa tiến thay vì quay lui, và hỏi người dùng trước.
