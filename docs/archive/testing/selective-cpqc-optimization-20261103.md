# CPQC — tối ưu điều phối và thứ tự nhân sự 03/11/2026

## Phạm vi đã chốt

Người dùng yêu cầu tối ưu thời gian nhưng giữ hạn mức Facebook và đối chiếu tiền. Bảng Thống kê mặc định xếp theo doanh số giảm dần, thiếu doanh số ở cuối; việc thiếu CPQC không chặn sắp xếp doanh số. Giữ lựa chọn lợi nhuận/ratio hiện có. Không đổi công thức bảng xếp hạng Ads.

Ba nhân sự Test đã xác nhận được đưa vào cấu hình loại khỏi Ads cùng Leader đã loại trước đó. Chỉ ẩn dòng nhân sự/KPI Ads, giữ chi phí trong tổng Team và giữ nguyên mapping lịch sử/nguồn Test.

## Bằng chứng và sửa đổi

Lượt ưu tiên 15:00 đầu tiên: 17 nguồn, mỗi nguồn một lần thử, 51 lượt CRM gọi reader, 17 trang; 181 dòng. Tổng wall time 1663,685 giây; tổng collection 1612,062 giây, publication 400,940 giây có chồng lấn nên không cộng hai phần. Lượt này trùng triển khai, không đủ điều kiện benchmark sạch. Chưa có telemetry tách request nguồn/khóa cho lượt cũ; không khẳng định toàn bộ thời gian collection là mạng Facebook.

- Schedule và tác vụ collection trùng dùng skip_locked: không giữ thêm worker để đợi publisher đang có khóa. Beat giữ đường khôi phục.
- Account ready đánh thức tác vụ công bố lịch hiện tại ngay; recheck schedule/collection, quyền ERP và nguồn vẫn qua run_schedule. Không đợi riêng mốc Beat 60 giây. Beat vẫn giữ để phục hồi khi mất thông báo.
- Ghi thời gian thành công từng operation reader account/insights/status vào evidence. Không ghi token, URL, dữ liệu khách. Các lượt lỗi/retry vẫn theo logic hiện hành.
- Không đổi reader, khoảng nghỉ quota, phân trang, cooldown, snapshot hoặc phép tính tiền; không reset lượt đang chạy.

## Kiểm thử

116 kiểm thử PostgreSQL và 9 kiểm thử sắp xếp qua; build frontend qua. Test concurrency mới chứng minh schedule trả về dưới một giây khi publisher giữ khóa, thay vì chiếm worker chờ. Test doanh số có thiếu CPQC vẫn xếp đúng, giá trị thiếu ở cuối, số 0 hợp lệ.

Chưa kết luận tốc độ đầy đủ sau sửa cho 17 tài khoản cho đến khi có một lượt cùng phạm vi không trùng triển khai. Cần tiếp tục đo 15 mốc/3 ngày theo ADR-0061.

Đo sau triển khai (hai nguồn history_audit, không cùng phạm vi lượt 17 nguồn): collection 61,287 và 76,069 giây. Lượt thứ nhất: account 16,087; insights 30,360; status 14,811 giây. Lượt thứ hai: account 30,917; insights 30,849; status 14,291 giây. Các phép đo này bao gồm giao tiếp reader và thời gian điều tiết bên reader, chưa tách riêng HTTP Meta. Chưa có bằng chứng mức cải thiện cho cả lượt 17 tài khoản. API sau triển khai giữ tổng tháng 10 1.457.801.887,5 và tháng 11 tại thời điểm kiểm 82.958.925 VND, không còn UUID đã loại ở dòng Ads. UI QA xác minh doanh số giảm dần, panel và mobile.
