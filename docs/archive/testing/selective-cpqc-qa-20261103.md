# QA CPQC chọn lọc — 03/11/2026

Theo [ADR-0061](../../decisions/0061-selective-cpqc-five-slots.md). Triển khai local, chưa nghiệm thu hiệu năng ba ngày.

## Kiểm thử

- 119 kiểm thử trên PostgreSQL QA độc lập đạt: chọn ưu tiên/luân phiên, năm mốc/chuyển tháng, công bố từng phần, quota/pause/quyền, rollback sai tiền/credential, handover checkpoint, snapshot cũ không ghi đè mới, CPQC và sự kiện bảng hạng.
- TypeScript/build đạt; migration check không phát sinh thay đổi ngoài 0022.
- UI desktop 1440×1000 và mobile 390×844 đạt: bốn mục đóng, không tràn drawer, tạm dừng/tiếp tục đúng request, Escape trả focus. Table và tổng CPQC nguyên vẹn. API UI test bị intercept toàn bộ; không gọi nguồn thật qua test này.
- Impeccable reviewer: ship; hai nhãn thời gian/ARIA được sửa và reviewer xác nhận resolved. Đây là review giao diện, không thay kiểm chứng nguồn.

## Bằng chứng dữ liệu thật

EDU tháng 10, snapshot fingerprint `bf1bb3875c889806a1ee8211e7fd3d3515c8ecc9b9a051aa68b518975d18d26d`:

| Thành phần | VND |
| --- | ---: |
| Nguồn Facebook quy đổi đã lưu | 1.457.801.887,5 |
| Đã phân bổ | 1.454.377.837,5 |
| Chưa phân bổ | 3.424.050 |
| Loại theo policy | 0 |
| Tổng Thống kê | 1.457.801.887,5 |
| Ads hiển thị 11 nhân sự | 1.452.477.337,5 |
| Nhân sự ẩn khỏi Ads nhưng giữ tổng Team | 1.900.500 |
| Chênh lệch từng người Ads cùng phạm vi | 0 |

126 tài khoản cấu hình có coverage 31 ngày. Không khẳng định đủ mọi tài khoản công ty hoặc khớp Sheet live. Chưa tự gán chi phí chưa nhận diện; tỷ giá/policy/doanh số giữ nguyên.

## Triển khai

Backup `backups/cpqc-selective-20261103/crm.dump`, `erp.dump`; image rollback before-selective-20261103. Migration 0022 additive. EDU đổi interval → selective qua ScheduleView với automation context hiện hành, có audit version 3 → 4, lúc 15:22:39 Việt Nam. Không đổi lịch Team khác. Backend/worker/Beat/frontend dùng bản selective-20261103.

Lượt cũ giữ checkpoint. Chuyển lịch hỗ trợ nhường tại ranh giới tài khoản; ready được giữ ở held khi cần, bản cũ không đè bản mới. Dữ liệu telemetry chỉ bắt đầu với collection selective, không hồi dựng số đo cho lượt cũ.

## Đo thực tế

Đo từ collection/items thật, lưu nguồn/trang/lượt gọi reader, thời gian thu thập/công bố/nhóm ưu tiên/tổng. Chờ/khác là phần ngoài thu thập và công bố, gồm queue/pause/downtime; không giả vờ đã tách toàn bộ quota bên trong reader.

Tại 15:34:30: chưa có lượt selective hoàn tất. Chưa đủ ba ngày/15 mốc. Không dùng QA giả hoặc thời gian lượt legacy làm kết quả cherry-picking. Kết quả cuối phiên được bổ sung bên dưới.

### Bổ sung đo và cập nhật thật

Lượt selective đầu tự tạo lúc 15:34:36, chọn 17/126 nguồn. Nguồn đầu thu thập 61,445 giây; mốc ghi dữ liệu công bố 15:36:55 (chưa phải phép đo browser-render). Đã kiểm chứng tiền nguồn/lưu bằng nhau và bảng Ads/Test tự nhận sự kiện, generation 10/10/10 lúc 15:38:56. Đây là dữ liệu thật, không phải fixture.

Lượt đầu có cập nhật triển khai công cụ đo xen kẽ, được đánh dấu measurement_qualified=false và có audit; giữ các thời gian quan sát nhưng không dùng làm baseline tốc độ sạch. Lượt tiếp theo dùng timestamp sau khi đối chiếu hoàn tất và các khoảng xử lý thực để tính phần ngoài xử lý; không trừ cộng đơn giản khi hai worker chạy chồng. Nếu thiếu khoảng đo thì hiển thị —. 43 kiểm thử tập trung (SQLite QA độc lập) bổ sung đạt sau sửa đo thời gian, gồm kiểm thử khoảng chồng và thời điểm kết thúc; 119 kiểm thử PostgreSQL ở vòng trước đã đạt.

Nghiệm thu ba ngày/15 mốc còn chờ. Không công bố trung bình toàn lượt khi chưa có lượt sạch hoàn tất. Chi phí nguồn được so từng campaign/ngày trước công bố; tổng tháng 10 và chênh lệch Ads phía trên đã kiểm chứng riêng.

Cuối phiên kiểm tra trên UI thật: đã lấy 9/17, đã công bố 8/17 nguồn của lượt đầu; lịch vẫn enabled, mốc kế tiếp 17:00, không có lỗi schedule. Backend/worker/Beat đều chạy image selective-20261103; django check đạt. Phần nghiệm thu đủ lượt sạch vẫn chờ, không coi 9/17 là hoàn tất.
