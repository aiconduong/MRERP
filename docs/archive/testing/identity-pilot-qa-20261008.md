# Kiểm chứng Identity pilot local — 08/10/2026

**Đã kiểm chứng local, chờ nghiệm thu người dùng.** Phạm vi theo [ADR-0030](../../decisions/0030-keycloak-local-pilot.md) và [acceptance](../../testing/identity-pilot-acceptance.md). Chưa triển khai production/VPS/Internet, SMTP hoặc SSO độc lập cho sản phẩm khác.

## Môi trường và bảo toàn dữ liệu

- Project `mrerp-identity-pilot`: ERP/frontend/worker/Beat, CRM/backend/worker/Beat và Keycloak; database, Redis, media riêng. Chỉ frontend 4193 và Keycloak 8083 bind `127.0.0.1`.
- Keycloak 26.8.0, PostgreSQL 16.13, Redis 7.4.7. Base Python/Node của pilot pin digest; dependency Python và package-lock được giữ trong repo.
- Không seed, migrate, reset password hoặc rebuild project debug/Tunnel. Đọc kiểm tra 4173 vẫn hoạt động; hồi quy mock/debug chạy trên project QA riêng `mrerp-qa-20261007`.
- Account/Employee pilot là dữ liệu giả tên Việt, gồm CEO/HR/Leader/Staff, khác Team, chưa có account, khóa và nghỉ việc. Không sao chép hồ sơ thật.
- Secret, password fixture, browser storage và backup chỉ nằm ở file/volume riêng bị Git ignore. Báo cáo không chứa credential.

## Kiểm thử và kết quả

| Nhóm | Kết quả và bằng chứng |
| --- | --- |
| Backend ERP | 242 pass, 0 fail, 0 skip trên PostgreSQL test DB, gồm 28 bài Identity và concurrency. Không chạy test trên DB nghiệp vụ debug/pilot. |
| Backend CRM | 32 pass, 0 fail, 0 skip; có test chỉ chuyển cookie pilot cấu hình, không chuyển cookie debug. |
| E2E hồi quy mock/debug | 33 pass / 22 spec, 0 fail/flaky/skip; mỗi spec reset DB QA riêng. Chuyển vai trò, hồ sơ, module ERP và CRM shell được giữ. |
| Identity trên trình duyệt thật | Đăng nhập CEO/HR/Leader/Staff; đổi password tạm bắt buộc; HR cấp tài khoản; Leader reset đúng Team và bị chặn ngoài Team; Staff bị chặn cấp account; retry cùng key không trả lại password; reset/khóa/nghỉ việc thu hồi phiên; mở không hồi sinh phiên cũ. |
| Tự đổi password | Bấm từ Hồ sơ của tôi → Keycloak → đổi password → quay lại ERP; không gửi password hiện tại tới ERP. |
| Phiên và CRM | Link sâu `/crm/orders`, nhiều tab, tải lại, cầu nối cookie pilot và API CRM; CSRF bị chặn khi thiếu token; mock login/debug switch trả 404 trong pilot; logout yêu cầu đăng nhập lại tại Keycloak. |
| Token/callback | Unit tests kiểm state/code replay, subject chưa liên kết, issuer/audience/signature/expiry, CSRF, backchannel sub/sid và jti replay. Không suy rằng đây là penetration test độc lập. |
| Cạnh tranh | PostgreSQL: hai tab chỉ refresh một lần; hai cấp account cạnh tranh chỉ tạo một Identity; retry cũ không ghi đè mở mới, kể cả timestamp bằng nhau. |
| Lỗi Identity | Dừng Keycloak thật: protected ERP/CRM trả 503, public careers 200. Khóa khi IdP mất kết nối vẫn chặn ERP. Khởi động lại: worker retry khóa và xác nhận trạng thái, sau đó HR mở được. Logout khi IdP ngừng xóa ERP và báo phần Identity chưa hoàn tất. |
| Giao diện | ERP desktop/mobile; login Keycloak có logo MR ECOM, tiếng Việt, đen–vàng; viewport 390px không tràn ngang. Không có persona ở pilot. |
| Kiểm tra nền | Django check, migration drift, frontend build, docs checker và diff check đạt. Frontend lint exit 0 nhưng còn cảnh báo hook ở module hiện có. OpenAPI validation 0 lỗi, 6 cảnh báo đặt tên enum hiện có. |

## Tải OIDC local

Mười account thật riêng trong realm giả; mỗi mức làm nóng 30 giây, đo 60 giây. Khoảng 80% đọc hồ sơ, 20% ghi notification preference hợp lệ. Token là token Keycloak thật; đặt hạn refresh phía ERP về quá khứ trong **DB pilot được guard** để buộc kiểm tra refresh trong lượt đo ngắn. Hai tab refresh cạnh tranh được kiểm thêm bằng PostgreSQL test. Đây không phải soak test nhiều giờ.

| Phiên | Đọc | Ghi | Lỗi HTTP | p50 | p95 | Cao nhất |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 5 | 786 | 195 | 0 | 98,10 ms | 162,24 ms | 198,27 ms |
| 10 | 1.596 | 393 | 0 | 86,49 ms | 173,46 ms | 251,16 ms |

Mỗi mức có chín mẫu Docker stats cho từng dịch vụ dưới đây trong pha đo. CPU là phần trăm một lõi; đây là đỉnh **quan sát được trong mẫu**, không phải mọi thời điểm.

| Phiên | ERP CPU / RAM đỉnh mẫu | Keycloak CPU / RAM đỉnh mẫu | PostgreSQL ERP CPU / RAM đỉnh mẫu |
| --- | --- | --- | --- |
| 5 | 55,95% / 104,5 MiB | 29,20% / 594 MiB | 57,78% / 74,49 MiB |
| 10 | 100,33% / 125,3 MiB | 13,13% / 612,9 MiB | 75,33% / 84,79 MiB |

Docker VM khoảng 7,63 GiB RAM, còn chạy dịch vụ khác và một phần hồi quy QA. Không đặt SLA hoặc suy ra cấu hình VPS từ số liệu này. Lượt warmup ban đầu trùng lúc launcher đang khởi động lại container bị ngắt kết nối; đã chạy lại sau khi dịch vụ ổn định. Không tính lượt bị ngắt vào bảng trên.

## Backup/restore

Snapshot khi các writer pilot và Keycloak dừng; lưu PostgreSQL ERP/CRM/Keycloak, media ERP/CRM, private fixture volume và cấu hình riêng. Manifest SHA-256 kiểm archive. Khôi phục vào `mrerp-identity-restore` với database volume/network khác, tạm sử dụng cùng cổng/issuer khi pilot dừng.

Kiểm chứng: login mới qua Keycloak đã restore, mở ERP/CRM theo quyền, tải PDF giả qua protected API và so SHA-256 khớp. Sau diễn tập đã dừng restore và bật lại pilot; debug không dừng. Chưa kiểm backup ngoài máy, mất cả host hoặc mục tiêu RPO/RTO production.

## Lỗi đã tìm và sửa trong đợt này

| Lỗi | Nguyên nhân / sửa và kiểm lại |
| --- | --- |
| Account mới chưa ghép được Employee | Keycloak mặc định bỏ unmanaged attribute. Cấu hình chỉ admin được ghi mã Employee, kiểm đúng UUID trước khi enable; kiểm provisioning thật. |
| Callback thành công nhưng API 401 | Access token thiếu audience của client introspection. Thêm audience mapper; giữ kiểm tra token, không bỏ gate. |
| Test cookie cũ fail ở pilot | Test hard-code `sessionid`/`csrftoken`. Runtime và test dùng cấu hình, có test không chuyển cookie debug sang CRM. |
| Nút tự đổi password bị từ chối | View kế thừa endpoint anonymous; đổi sang SessionAuthentication và kiểm Identity session. Thêm test và bấm thực tế trên trình duyệt. |
| Retry cũ / thao tác cùng timestamp | Dùng sequence tăng dưới khóa Employee thay vì phụ thuộc timestamp và UUID ngẫu nhiên; từ chối tác vụ bị thay thế và giữ trạng thái rõ. |
| Ghi log callback chứa query | Redact code/state trên log server; DEBUG tắt ở OIDC. Test kiểm redaction. |
| Theme đăng nhập mất bố cục cha | Khôi phục stylesheet kế thừa trước phần màu/logo MRERP; kiểm desktop và 390px. |

## Bàn giao và giới hạn

Launcher [start-identity-pilot.bat](../../../start-identity-pilot.bat), [hướng dẫn](../operations/identity-pilot.md), [contract](../../architecture/identity-pilot-contract.md). Bằng chứng riêng trong `tmp/identity-pilot/` và `tmp/identity-*.log`: lifecycle, outage, load, ảnh, E2E, snapshot/restore. Không chia sẻ browser storage/credential/snapshot.

Nghiệm thu nghiệp vụ, triển khai từ xa, hardening production, MFA/break-glass, secret rotation production và backup ngoài host giữ trạng thái riêng. Không dùng mock trên dữ liệu pilot để vượt lỗi đăng nhập. Không commit/push GitHub trong đợt này.

Tham chiếu triển khai: [Keycloak OIDC endpoints](https://www.keycloak.org/securing-apps/oidc-layers) và [Keycloak container](https://www.keycloak.org/server/containers).
