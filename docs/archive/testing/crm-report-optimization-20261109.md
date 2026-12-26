# Tối ưu báo cáo CRM và tải 100 phiên — 09/11/2026

## Kết luận

Đã hoàn thành một lượt tải 100 phiên đủ 30 phút, xử lý lỗi hết RAM của bộ phát tải và đối chiếu dữ liệu thành công. **Chưa đạt mục tiêu p95 dưới 5 giây khi có 80 Reload.** Không nghiệm thu hiệu năng VPS hoặc triển khai app thật. Mã giữ lại khớp SHA-256 của lượt đo đủ thời lượng; thử nghiệm thêm không đạt đã được hoàn nguyên.

## Thay đổi giữ lại

- Cache quy đổi snapshot nén bằng zlib, giữ nguyên Decimal và cấu trúc; tối đa 16 MiB trước nén, 512 KiB lưu, TTL 60 giây. Lỗi cache quay về tính từ nguồn. Key gồm publication/scope/quy tắc, snapshot mới không chờ TTL.
- Cache response campaign/cost-details 60 giây, vẫn kiểm quyền ERP mỗi request và đổi key theo publication; Thống kê giữ 15 giây.
- Campaign report dùng values projection và dùng lại reset đã đọc, tránh dựng model reset lặp trên từng dòng.
- Driver tải hết phản hồi campaign theo khối 64 KiB, chỉ giữ version cần theo dõi. Giới hạn riêng 384 MiB và MALLOC_ARENA_MAX=2. Watchdog dừng QA nếu driver thoát sớm.
- Không thay công thức CPQC, tỷ giá, giao diện, dữ liệu lịch sử hoặc cấu hình/lịch thật.

## Phương pháp

Dùng bản sao PostgreSQL cô lập và 100 phiên đăng nhập native; 8 Team, 80 tài khoản, 200 campaign/người/ngày. 15 phút với lịch nền 50 Ads, tiếp 15 phút với 80 Reload. Meta được giả lập; Webcake gửi payload giả qua endpoint và worker thật. Không dùng token nguồn thật, không công khai port, không ghi database thật. Giới hạn CPU ứng dụng tổng 8, cùng cấu hình lượt trước. Máy local còn chạy các ứng dụng khác nên không thay nghiệm thu VPS riêng. HTTP driver không đo render trình duyệt.

## Lượt hoàn thành, mã được giữ lại

| Pha | Thời gian | Request | Lỗi vận chuyển | p95 chung |
|---|---:|---:|---:|---:|
| 50 Ads + 100 phiên | 902,68 giây | 33.617 | 0 | 4,73 giây |
| 80 Reload + 100 phiên | 903,19 giây | 29.118 | 1 | 11,32 giây |

Tổng hai pha: 1.805,87 giây, 62.735 request, 1 timeout; không có HTTP 5xx trong kết quả driver. Không gộp warm-up 25 phiên vào tải 100 phiên.

| Nhóm request | p95 pha 50 Ads | p95 pha 80 Reload |
|---|---:|---:|
| Mở Thống kê đầu pha | 9,41 giây | 9,68 giây |
| Cập nhật Thống kê | 4,18 giây | 12,39 giây |
| Chi phí | 4,92 giây | 12,26 giây |
| Campaign | 4,82 giây | 11,22 giây |

Lịch nền công bố 8/8 Team và đối chiếu xong trong 80,77 giây. 80/80 Reload hoàn thành và đối chiếu trong 366,20 giây, không lấy chồng nguồn. Driver duy trì khoảng 42–55 MiB ở các mẫu, không OOM; CRM/ERP/DB/Redis không OOM. 356 probe app thật đều thành công, p95 67 ms, tối đa 124 ms, RAM Windows thấp nhất trong các mẫu 1.408 MiB. Probe phiên đăng nhập không chứng minh mọi màn hình thật không chịu tranh chấp tài nguyên.

## Đối chiếu dữ liệu

- 80 nhân sự: 6.300.000 VND CPQC/người; tổng 504.000.000 VND. 8/8 bảng chi phí Team bằng Thống kê cùng ngày, mỗi Team 63.000.000 VND; 0 sai lệch.
- 895 đơn giả lập mới vào inbox đủ, 89 lượt gửi lại không nhân đôi; 0 thiếu ID và 0 lỗi vận chuyển webhook.
- Toàn ledger QA gồm các lượt trước: 2.135 đơn, doanh số 21.350.000 VND; kết quả HTTP Thống kê khớp ledger cho từng nhân sự. Đây là tiền giả lập, không phải doanh số công ty.
- Hash toàn bộ trường của 575.418 CampaignDay, 16 SheetDay và 1.339 Order đã có trước lượt đo giữ nguyên. 144.000 dòng campaign seed ban đầu không đổi spend.

## Thử nghiệm bổ sung không giữ lại

Tăng từ 2 lên 4 thread/worker không cải thiện ổn định trong tiền kiểm; đã trả về 2. Thử bỏ dựng campaign detail không được yêu cầu và cache thêm selected rows giảm phép đo đơn lẻ, nhưng pha 80 Reload xuất hiện hàng trăm timeout. Đã dừng thử nghiệm, hoàn nguyên cả hai thay đổi; không dùng kết quả đo đơn lẻ để thay bằng chứng tải. Hash lịch sử của thử nghiệm này cũng không đổi. Không khẳng định riêng cache là nguyên nhân duy nhất vì các thay đổi được thử cùng nhau.

Mã ứng dụng cuối khớp cả 9 hash trong bằng chứng lượt hoàn thành. Các cải tiến ghi log/progress của driver vẫn giữ, không đổi hành vi app. Mọi dịch vụ QA đã dừng sau kiểm tra; giữ bản sao và bằng chứng trong thư mục Git-ignored để chẩn đoán tiếp.

## Kiểm chứng và phần còn thiếu

Regression 252 ca đạt cho phiên bản giữ lại, gồm cache nén, publication mới, cache lỗi, phân quyền, chi tiết, CPQC và báo cáo. OpenAPI validate đạt. Không đổi frontend nên không build lại app thật.

Điểm còn thiếu là độ trễ khi công bố nhiều snapshot liên tiếp. Dữ liệu cho thấy thời điểm này trùng với hàng đợi HTTP và CPU tăng; chưa có bằng chứng đủ để quy về một truy vấn duy nhất. Cần đo riêng cache miss/rebuild trong lúc publication và giảm tính lại toàn kỳ khi chỉ một người/ngày thay đổi. Chưa triển khai read model mới hoặc thay cách tính để đạt số benchmark. **Chưa thể cam kết phục vụ 100 người dưới 5 giây trong kịch bản này.**

Lượt trước: [sửa publication, overlay và hiệu năng](crm-scale80-fixes-20261109.md). Harness và giới hạn: [ops/scale80](../../../ops/scale80/README.md).
