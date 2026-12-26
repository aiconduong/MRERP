# Đo pacing thu thập CPQC trên VPS — 13/11/2026

Phục vụ [ADR-0078](../../decisions/0078-cpqc-request-budget.md). Đo chỉ đọc lúc khoảng 10:50 giờ Việt Nam: không gọi Meta, không ghi DB, không restart. Nguồn là evidence của `CampaignCollectionItem` (số request, giây chờ pacer, giây HTTP do Reader trả về) trong 72 giờ trước mốc đo, file pacer và log sự kiện Reader. Không ghi ID/tên tài khoản hoặc dữ liệu khách. Kết quả thô nằm ở artifact private `tmp/cpqc-pacing-measure-20261113/`.

## Môi trường tại mốc đo

| Mục | Giá trị |
|---|---|
| Reader | `cpqc-group-r9-20261113`, khởi động 10:17 |
| Worker | `facebook-group-20261113`, `FACEBOOK_CPQC_GROUP_READ=1`, khởi động 10:17 |
| Beat | `facebook-seven-slots-20261112` |
| Máy | 2 CPU, 3,9 GB RAM |
| Tài khoản Meta đang khả dụng | 129 |
| Pacer hiện tại | 5 giây |

**Mọi lượt trong cửa sổ đo đều chạy trước khi bật đọc nhóm** (slot 09:00 là lượt cuối). Số dưới đây là baseline đọc đơn tài khoản; slot 13:00 sẽ là lượt nhóm đầu tiên có thể đo.

## Kết quả tổng

| Chỉ số | Giá trị |
|---|---:|
| Lượt thu thập | 148 |
| Job hoàn tất / lỗi | 1.293 / 0 |
| Request Graph | 4.445 |
| Trong đó kiểm quyền `me/permissions` | 50% (2 trên 4 request mỗi tài khoản) |
| Tổng giây chờ pacer | 46.393 |
| Tổng giây HTTP thực | 2.318 |
| Chờ pacer trung bình mỗi request | 10,44 giây |
| HTTP trung bình mỗi request | 0,52 giây (trung vị 0,49) |
| Sự kiện rate-limit từ Meta | 0 |
| Lỗi HTTP 400 code 100 | 16 |

**95% thời gian thu thập là chờ pacer do Reader tự đặt; Meta không chặn lần nào trong 72 giờ.**

Mức khoảng chờ cao nhất của từng lượt: 5 giây ở 40 lượt, 15 giây ở 96 lượt, 30 giây ở 9 lượt, 60 giây ở 2 lượt. Nghĩa là header usage của Meta thường ở mức ≥ 60%, khi đó pacer tự lên 15 giây. Hiện chưa ghi lại header nào và giá trị bao nhiêu đã đẩy mức chờ lên.

## Slot theo lịch, cùng 34 tài khoản và 2 ngày

| Slot | Phút | Request | Kiểm quyền | Giây chờ | Giây HTTP | Mức chờ cao nhất |
|---|---:|---:|---:|---:|---:|---:|
| 13/11 02:00 | 37,6 | 136 | 68 | 1.986,5 | 72,7 | 15 |
| 13/11 06:00 | 16,6 | 136 | 68 | 714,9 | 68,7 | 5 |
| 13/11 09:00 | 16,1 | 136 | 68 | 681,3 | 71,8 | 5 |

Khi pacer ở 5 giây: 136 × 5 = 680 giây, khớp với số đo. Slot 02:00 lâu gấp đôi vì chạy ngay sau 30 lượt `daily_audit` từ 00:00 đến 01:53; trong chuỗi đó khoảng chờ tăng 5 → 15 → 30 giây và vẫn ở 15 giây khi slot bắt đầu.

Các loại lượt khác trong 72 giờ: `daily_audit` 105 lượt, 1.664 request; `history_audit` 23 lượt, 332 request; `missing_day` 1 lượt, 87 tài khoản, 54,8 phút, có lúc lên 60 giây; `full` 1 lượt, 46 tài khoản, 103,4 phút.

## Giới hạn

- Log Reader không có dòng access theo endpoint, nên chưa tách được phần quota do xác minh Ads cho đơn Webcake dùng chung.
- Mười sáu lỗi 400 code 100 chưa được truy nguồn trong lượt đo này.
- Số liệu không cho biết Apps Script cũ có còn chạy trên cùng tài khoản quảng cáo và làm tăng usage hay không.

## Sau triển khai ADR-0078

Sáu slot từ 13/11 15:00 đến 14/11 09:00: 34–35 tài khoản, 37–38 request (1 kiểm quyền), 4,2–5,5 phút, mức chờ luôn 5 giây; slot đọc nhóm 13:00 trước đó là 84 request, 8,4 phút. Chi tiết và phát hiện về lỗi 400 của xác minh Ads ở [ADR-0078](../../decisions/0078-cpqc-request-budget.md).
