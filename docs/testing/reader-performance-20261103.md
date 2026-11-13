# Đo đủ 17 tài khoản sau tối ưu reader — 03/11/2026

## Phạm vi và kết quả

Lượt thật dùng đúng 17 account UUID và cùng ngày nguồn 03/11 như lượt đối chiếu trước. Không restart hoặc sửa code trong khi các account đang thu thập. Lượt mới bắt đầu 16:51:04,805 và hoàn tất công bố/đối chiếu 17:14:08,613 giờ Việt Nam. Wall time tính cả khoảng chờ đầu lượt, không loại bỏ thời gian bất lợi.

| Chỉ số | Kết quả |
|---|---:|
| Hoàn tất và công bố | 17/17 |
| Lần thử | 17, không retry |
| Trang Insights | 17 |
| Dòng campaign/ngày lưu | 183 |
| Tổng thời gian | 1.383,807 giây — 23 phút 04 giây |
| Lượt trước cùng danh sách/ngày | 1.663,685 giây — 27 phút 44 giây |
| Chênh lệch quan sát | Giảm 279,878 giây, khoảng 16,82% |
| Thu thập | 835,726 giây; trung bình 49,160 giây/account; min 35,432, max 50,924 |
| Công bố, gồm kiểm nguồn | 508,035 giây |
| Ngoài các khoảng xử lý ghi nhận | 40,114 giây, gồm chờ đầu lượt |
| Gọi Meta | 102; trong đó 68 kiểm quyền |
| Chờ pacing, gồm thu thập/công bố | 1.284,528 giây |
| HTTP, gồm thu thập/công bố | 54,309 giây |
| Chờ retry | 0 |

Các tổng thời gian phase không dùng làm thời gian wall; trường hợp có overlap phải lấy hợp các khoảng theo clock. Lượt trước trùng triển khai, không đủ điều kiện benchmark sạch: mức giảm trên là so sánh hai lần quan sát, không phải cam kết tăng tốc hoặc thí nghiệm cô lập từng thay đổi.

## Nguyên nhân và thay đổi đã kiểm chứng

- Reader cũ kiểm quyền lặp giữa đọc metadata và trang Insights đầu. Operation gộp giảm bước thu thập của account một trang từ 5 xuống 4 request Meta; vẫn có metadata thật, kiểm cuối thu thập và trước/sau công bố.
- Pacer cũ cộng đủ khoảng nghỉ sau response dù đã giữ khoảng cách khởi chạy. Bản mới tính start-to-start, giữ 5/15/30/60 giây, usage và Retry-After/regain; waiter kiểm lại cooldown, pacing state tồn tại qua restart.
- Chi phí thời gian còn lại chủ yếu là pacing cho các request dữ liệu và kiểm quyền. Tổng toàn lượt vẫn hơn một phút/account khi tính công bố, không quảng bá 49 giây thu thập là thời gian hoàn tất account.

## Tính đúng và tự cập nhật

Đối chiếu cuối lượt: nguồn quy đổi = đã phân bổ + chưa phân bổ + loại có lý do; chênh lệch với báo cáo bằng 0. Snapshot nguồn so với các dòng lưu của 17 account không có chênh lệch. Các khoản chưa gán người vẫn được giữ riêng trong tổng, không tự gán. Đây là bằng chứng trong phạm vi account đã cấu hình/snapshot thu được, không chứng minh bao phủ nguồn ngoài cấu hình hoặc khớp Sheet.

Thống kê đọc snapshot mới; Ads/Test generation 42 tự hoàn tất lúc 17:14:26, không chạy đồng bộ bằng tay. Đối chiếu CPQC từng nhân sự Ads đã lưu với projection CRM hiện tại không có chênh lệch. Test giữ nguồn Kanban. Tháng 10 cũng đối chiếu chênh lệch 0; không đổi công thức/nguồn doanh số.

121 kiểm thử CRM và 20 kiểm thử reader qua. Bản mới đã bật local. Chưa đủ nghiệm thu dài hạn 15 mốc/3 ngày theo ADR-0061.
