# Đóng gói và đưa bản Node lên (ADR-0140, ADR-0143)

| File | Dùng để |
|---|---|
| `Dockerfile` | Một image `mrerp-node:<tag>` cho mọi dịch vụ: erp-api, crm-api, workers, hai bộ đọc |
| `compose.node.yaml` | Nạp sau cùng, sau mọi file compose của prod (kể cả `compose.cutover-pins.yaml`). Chỉ đổi image, lệnh chạy, lệnh kiểm sức khỏe và tên CSDL (`mrerp_node`, `mrecrm_node`) của 12 container. Mạng, volume, file bí mật và giới hạn CPU/RAM giữ như prod |
| `rehearse.sh` | Chạy thử trên VPS với CSDL nháp, không đụng prod |
| `RUNBOOK.md` | Các bước ngày đổi bản, giờ dự kiến, màn thiếu số, điểm kiểm tra |
| `build-final.sh` | Build image cuối `mrerp-node:node-YYYYMMDD`, băm mã nguồn, kiểm user 1001/65532, in container sẽ lên |
| `snapshot.sh` | Mốc T−0:15: ghi số tháng 12 và nhân sự từ CSDL cũ ra `OUT` (chỉ đọc) |
| `check.sh` | Sau khi đổi: 8 điểm kiểm tra và phần trăm đã tải lại so với snapshot; chạy lặp lại được |
| `dec-counts.sh`, `progress.py` | SQL đếm dùng chung (chỉ đọc) và bảng phần trăm |
| `compare/` | S1: so tháng 12 (`compare-dec.sh`, `diff.py`) và báo cáo CPQC theo Team (`erp_ctx.py`, `crm_report.*`, `cmp_report.py`) giữa prod và nháp |
| `compare-get.py`, `list-routes.ts` | `STAGE=compare`: so mọi GET không tham số giữa Django prod và Node nháp khi chưa đăng nhập |
| `../.dockerignore` | Bỏ `node_modules`, test, `TODO-PORT.md` khỏi image |

## Container prod → lệnh Node

| Container | Lệnh |
|---|---|
| backend | `tsx services/erp-api/src/main.ts` |
| crm-backend | `tsx services/crm-api/src/main.ts` |
| crm-worker | `tsx services/workers/src/main.ts crm-worker`, `WORKER_CONCURRENCY=1` như prod |
| crm-beat | `... crm-beat` |
| webcake-webhook-worker, webcake-history-worker, google-sync-worker, report-warmer | `... <tên container>` |
| worker, beat (ERP) | `... erp-worker`, `... erp-beat` (prod bật từ 26/12/2026; đổi image `backend` thì đổi cả `worker`, `beat`) |
| facebook-reader, google-ads-reader | `tsx services/<reader>/src/server.ts`, user 65532, chỉ đọc, `/tmp` là tmpfs |

Đã kiểm 07/12/2026: `docker compose config` với đúng bộ file compose và `deploy.env` của prod ghép được. Lệnh này chỉ in ra, không chạy gì.

## Chú ý trước khi lên prod

- **Lịch crm-beat:** prod chạy `facebook_celery.py`, chỉ giữ 2 task `dispatch_collections` và `run_schedules`. Bản Node phải lọc giống vậy, nếu không sẽ chạy thêm `purge_sources` (xoá nguồn) và các task prod đang tắt. Đã báo S1, chủ của `services/workers`.
- **RAM:** crm-worker ở prod giới hạn 384m. Phải đo bản Node lúc chạy thử trước khi giữ mức này.
- **Hàng đợi:** Celery và BullMQ không dùng chung hàng đợi. Phải dừng Celery worker/beat trước khi bật bản Node, để hai bên không chạy trùng.
- **File cấu hình:** Node đọc cùng các file như Django (ví dụ `WEBCAKE_TEST_CONFIG` của URL nhận đơn Webcake/LadiPage, thư mục `/app/media`). `compose.node.yaml` không đổi volume và env của prod nên các file này vẫn được gắn; khi chạy thử thiếu chúng thì URL nhận đơn báo "Kết nối thử chưa bật", đó là do môi trường.
- **Biến `MRERP_CRM_COMPANY_READ_TEAM_UUIDS`:** prod đặt ở `compose.vps-production.yaml` (bắt buộc) cho backend; `compose.node.yaml` nạp sau nên giữ nguyên. Thiếu biến này thì crm/context cho HR/Leader chỉ ra nhân sự Team mình. Nháp lấy từ backend prod.
- **Chép dữ liệu:** `tools/fresh-start` chép thêm `crm_domain_webcakeworkspacesweep`, là công tắc "Tự đọc đơn" Webcake của Team (ADR-0107/0108). Thiếu bảng này thì sau khi đổi, mọi Team bị tắt tự đọc đơn.

## Chạy thử (cần người dùng duyệt từng lần chạy trên VPS)

```bash
STAGE=db ./deploy/rehearse.sh                          # CSDL nháp + chép từ prod (chỉ pg_dump) + so số dòng
STAGE=image TAG=rehearse-YYYYMMDD ./deploy/rehearse.sh # build image
STAGE=api TAG=rehearse-YYYYMMDD ./deploy/rehearse.sh   # bật erp-api, crm-api trên CSDL nháp, kiểm /healthz
STAGE=compare ./deploy/rehearse.sh                     # so GET chưa đăng nhập Django prod / Node nháp
STAGE=down ./deploy/rehearse.sh                        # xoá sạch
```

`STAGE=api` chỉ chạy được sau khi S1 báo bản Node đã qua `tsc` và `vitest`.

`STAGE=workers` (đã chạy 07/12 khi người dùng duyệt) bật crm-worker, crm-beat, webcake-history-worker, google-sync-worker, report-warmer trên CSDL nháp. Các worker này đọc thật Facebook, Google, POS và Webcake, chỉ bằng GET (ADR-0115), không gắn cert `facebook-config-tls`. Chưa bật khi chạy thử: webcake-webhook-worker, hai bộ đọc, erp-worker/beat.

## Quay lui về Django

Theo ADR-0143, quay lui là bật lại Django **với CSDL cũ**. Dữ liệu nhập trên Node từ lúc đổi không theo về.

1. Dừng các container Node: `docker compose <các file prod> -f compose.node.yaml stop`.
2. Bật lại bằng đúng bộ file compose của prod nhưng **bỏ** `compose.node.yaml`: `docker compose <các file prod> up -d`. Image Django vẫn còn trên VPS, không cần build.
3. Kiểm `/healthz` của backend và crm-backend, cùng log của crm-beat.

**CSDL mới (người dùng chọn 07/12/2026: "CSDL mới, cùng chỗ"):** Node dùng `mrerp_node` và `mrecrm_node`, tạo trong chính container Postgres ERP và CRM của prod. `compose.node.yaml` đặt `POSTGRES_DB` / `CRM_DB_NAME` cho các container Node (đổi được bằng `NODE_ERP_DB_NAME`, `NODE_CRM_DB_NAME`). CSDL cũ `mrerp`, `mrecrm` không bị ghi. Bỏ `compose.node.yaml` là Django tự về CSDL cũ, nên quay lui không cần bước đổi CSDL.
