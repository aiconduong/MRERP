# QA combo EDU — 06/11/2026

## Phạm vi

Theo [ADR-0068](../../decisions/0068-webcake-employee-connections.md), chấp nhận lựa chọn combo sách có giá PHP và ship rõ mà không bắt tên từng cuốn. Không đổi UI, CPQC, tỷ giá hay quyết định đơn cũ. Không đặt đơn mới hoặc thao tác trang chạy ads thật.

## Kiểm thử

72 bài thuộc test_webcake_team_mapping, test_webcake_blacklist, test_webcake_webhook và test_webcake_reporting đạt trên PostgreSQL 16 QA cô lập. Bao gồm gửi đồng thời, nhận diện combo, blacklist, nghi trùng giữa combo chưa định danh và sách có tên, cả nhóm pending cùng SĐT/ngày, retry và replay. Trên SQLite: 70 đạt, 2 bài khóa PostgreSQL bỏ qua; sau đó đã chạy đủ trên PostgreSQL. Database QA đã dừng/xóa sau kiểm tra.

## Triển khai và bằng chứng local

- Sao lưu DB tại config-private/backups/before-edu-combo-20261106.dump (ngoài Git); giữ image mrerp-crm:before-edu-combo-20261106.
- Triển khai backend, CRM worker và webhook worker cùng image đã kiểm thử; không migration, không bật pull token.
- Retry #026/#027/#028 qua API Review có kiểm quyền/version/audit, dùng payload webhook đã lưu. Worker accepted cả ba; mỗi đơn 1199 PHP tiền hàng, ship 0. Không ép trạng thái trong DB.
- Accepted ledger trước: PHP 4 đơn/3296 PHP, VND 8 đơn/1780000 VND. Sau: PHP 7 đơn/6893 PHP, VND giữ nguyên. Tăng 3 đơn/3597 PHP; quy đổi theo cấu hình 404,1 là 1453547,7 VND.
- Phát lại kỹ thuật payload gốc mỗi đơn hai lần qua đầu nhận có xác thực: HTTP 200, duplicate=true, accepted; số đơn và tiền không tăng. Đây không phải bằng chứng Webcake giao lại thực tế.
- Bảng đang mở xác nhận LINHTX ngày 06/11: 7 đơn/2785461,3 VND; tháng 11: 15 đơn/4565461,3 VND. Không bấm Làm mới để kiểm tra số này.

Giữ nguyên dữ liệu nguồn PHP/ship riêng. Không tuyên bố nghiệm thu mọi form hoặc chịu tải lớn từ bộ kiểm thử này. Rollback image đã giữ và cấu hình trước; không reset inbox hay ledger.
