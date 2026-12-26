# Đối chiếu Ads–radio và duyệt nhóm — 11/11/2026

Phạm vi theo [ADR-0074](../../decisions/0074-webcake-order-ads-attribution.md). Đã triển khai VPS; không duyệt hoặc phân bổ lại đơn thật để thử nghiệm.

## Hành vi

- Đơn mới có Ad/Campaign ID được xác minh qua Facebook Reader, đối chiếu UUID nhân sự với `radio_input_3`. Trùng người thì tiếp tục luồng ghi nhận hiện có; thiếu ID thì giữ căn cứ radio hợp lệ. ID sai/lỗi nguồn không bị coi là thiếu ID.
- Đúng hai nhãn nghiệp vụ: **Lệch nhân sự Ads**, **Nghi trùng đơn**. Một đơn có thể mang cả hai nhãn. Lỗi cấu hình/kỹ thuật nằm trong phần dữ liệu cần bổ sung.
- Nhóm giữ cùng Team, page, ngày, cặp nhân sự và campaign; nghi trùng còn giữ căn cứ khách/sản phẩm. Duyệt chỉ những UUID và phiên bản đã chọn, không tạo quy tắc cho đơn tương lai.
- Bỏ chọn ngoại lệ, xem căn cứ Ads/radio và đơn nghi trùng, lưu lựa chọn khi đổi nhóm, xem lịch sử. Loại trùng không yêu cầu chọn nhân sự. Đơn được giữ chuyển về worker để kiểm tra và ghi nhận, không tuyên bố đã cộng tiền ngay tại nút duyệt.
- Đơn lịch sử mới nhập cũng qua hàng đợi đối chiếu. Đơn đã ghi nhận không bị xử lý lại; tỷ giá, Sheet, CPQC và kiểm tra trùng nguồn giữ nguyên.

## Bằng chứng kiểm thử

| Phần | Kết quả |
| --- | --- |
| Regression Webcake trên PostgreSQL QA cô lập, bản ghép với reconciliation | 226 kiểm thử đạt |
| Kiểm thử tập trung sau bổ sung database defaults cho triển khai cuốn chiếu | 28 kiểm thử đạt; không còn migration chưa tạo |
| Reader và mTLS bằng dữ liệu giả, container không có Internet | 26 kiểm thử đạt |
| E2E giao diện | Đạt: nhóm 100 đơn, chọn 99, cả hai nhãn, giữ lựa chọn, loại không chọn nhân sự, lịch sử, mobile 390 px |
| Build frontend trên stage `sync-time` cộng ba file giao diện duyệt nhóm | Đạt |
| Lint | Không lỗi; còn cảnh báo React `set-state-in-effect` |
| OpenAPI và tài liệu | Schema validate đạt; chạy docs checker và diff check |

Bao gồm kiểm thử PostgreSQL hai lần duyệt đồng thời: một yêu cầu được chấp nhận, yêu cầu còn lại trả 409; worker chạy lại không tạo đơn thứ hai. Kiểm thử phạm vi Team, thiếu quyền, bằng chứng đổi sau khi mở nhóm, phát lại yêu cầu, Ads lỗi, ID mâu thuẫn, radio thiếu/sai, lịch sử và Sheet overlap.

## Triển khai và đối chiếu thật

- Backend cơ sở: `mrecrm-vps:ads-attribution-20261111`, migration 0039 và merge 0041 giữ migration reconciliation 0040. Chat điều phối sau đó ghép ba file scheduler/freshness thành `mrecrm-vps:sync-recovery-api-20261111` trên chính image này.
- Reader: `mrerp-facebook-reader:ads-attribution-20261111`.
- Frontend: `mrerp-frontend:ads-review-groups-20261111-r2`, kế thừa `sync-time`; giữ production server và các cập nhật trước. Bản đầu có lỗi quyền đọc static file; đã sửa `COPY --chown=node:node`. HTML `/crm`, JS và CSS qua HTTPS đều 200; API nhóm chưa đăng nhập trả 403.
- `compose.webcake-attribution.yaml` bật flag trên API, webhook worker, history worker. Webhook worker có mạng Reader riêng và certificate client chỉ đọc; không có token Meta trong CRM.
- Đã thử đọc căn cứ một đơn hiện hữu: Ads và radio chỉ ra hai nhân sự khác nhau, đúng cờ `ads_mismatch`; employee, trạng thái và bằng chứng đã lưu của đơn đó không đổi. Worker trực tiếp gọi Reader qua mTLS cũng xác minh được quan hệ Ad–Campaign thật, không dựa cache.
- API nhóm trả 200 với danh tính ERP được cấp quyền. Không gửi đơn giả hoặc bấm duyệt đơn thật trên VPS.
- Trình duyệt trong chat gặp `ERR_CONNECTION_RESET`; chưa xác nhận thao tác UI trong phiên đăng nhập production. HTTP công khai và API có quyền đã được kiểm chứng riêng; E2E thao tác dùng dữ liệu giả.

## Bảo toàn dữ liệu và vận hành

Đã `pg_dump -Fc` trước migration. Đối chiếu hash theo toàn bộ trường cũ và từng khóa chính trước/sau bật tính năng:

| Dữ liệu đã có | Số dòng kiểm tra | Thay đổi |
| --- | ---: | ---: |
| Order / OrderLine | 274 / 274 | 0 |
| WebcakeReportOrder | 224 | 0 |
| WebcakeReportBinding | 55 | 0 |
| AdCost / CpqcPolicy | 10 / 4 | 0 |
| SheetDay / SalesExchangeRate | 16 / 1 | 0 |

Hash blacklist và container ID của Facebook worker/beat/database giữ nguyên qua rollout attribution. Reader có lần khởi động lại; một lượt Facebook gặp lỗi mạng trong khoảng đó đã được báo chat sở hữu scheduler để retry theo checkpoint, không reset lịch sử.

Bản dump, cấu hình trước đổi và hash kiểm tra ở thư mục riêng trên VPS `/home/admin/mrerp-vps-test/ads-attribution-20261111/`, không đưa dữ liệu/secret vào Git. Chỉ roll forward khi đã có đơn mang bằng chứng phiên bản mới; không hạ schema hoặc phục hồi dump cũ đè lên đơn phát sinh. Tắt flag chỉ ngừng đánh dấu đơn mới, không xóa bằng chứng hay quyết định đã lưu.

Giới hạn được giữ: reconciliation vẫn từ chối chứng nhận page có nhiều binding nhân sự khi không đủ căn cứ. Quyền đọc lịch sử Webcake không được mở rộng bởi thay đổi này.
