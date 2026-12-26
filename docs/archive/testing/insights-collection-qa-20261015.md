# CPQC Insights backend — QA 15/10/2026

Phạm vi [ADR-0037](../../decisions/0037-insights-only-backend-collection.md). Chỉ local, không phải nghiệm thu tiền Meta thật.

- CRM regression: 155 tests pass trên PostgreSQL QA. Tập collection/campaign sau chỉnh scope: 41 pass. Kiểm tra Insights-only không gọi campaigns, Decimal, trùng/conflict, empty coverage, lỗi trang giữa, queue outage, quota, token dừng, revision, lease/restart, pause/cancel, rollback publication và hai request đồng thời chỉ tạo một đợt.
- Hai E2E QA pass: mở panel → tạo đợt → reload → backend ready → công bố và giữ bảng; nguồn blocked không tự retry, resume/pause rõ ràng, Escape/Đóng, mobile 390px. Lần đầu gặp Vite QA giữ source cũ, restart frontend rồi kiểm lại; lỗi Escape khi nút bị unmount đã sửa bằng listener chỉ khi panel mở.
- Worker/Beat/Redis + reader mTLS giả thật trong QA: tạo một collection, không browser; worker lấy Insights rỗng, Beat chuyển ready với fetched=1, published=0. Không gọi Meta thật. Việc công bố vẫn cần phiên ERP mới, được kiểm qua API/E2E; không giả cơ chế xác thực background.
- Build frontend đạt (còn cảnh báo bundle lớn đã có), OpenAPI validation đạt, migration drift không có, docs checker và diff check đạt tại mốc triển khai.
- Backup CRM private trước migration 0011; không đưa backup/credential vào Git. Dừng worker/Beat khi chuyển, migration cộng thêm, giữ đơn/Sheet/AdCost và báo cáo cũ.

Chưa nghiệm thu: tốc độ hoặc số tiền của 126 tài khoản Meta thật. Lần kết nối thật trước thay đổi báo token không hợp lệ; đợt này không tự khởi chạy lại bằng credential đang lỗi. Không tuyên bố đã khớp CPQC EDU. Nguồn đủ được thu thập không đồng nghĩa đã đối chiếu Sheet.


### Đối chiếu request thật 16/10/2026

User xác nhận bản text Downloads/apps-script-chi-phi-ban-doc.txt là code Leader đang chạy. Script: 101 account cố định, hôm qua+hôm nay GMT+7, Insights campaign/day, fields date_start/account_name/campaign_name/spend, limit1000, URL v19.0; chỉ VIT được sync sang CPQC. Trigger creator mỗi30phút có trong code; chưa đọc execution history hoặc trigger thực tế.

Live A/B cùng token được giữ trong reader: MR - EDU91 (act_1990666331581570), 2026-10-15: script-shaped request và backend-shaped request đều51dòng,300.22USD, fingerprint các bộ ngày/tên/spend giống nhau. Đọc xuyên CRM mTLS reader cùng fingerprint trong2.54giây. Không sửa Google Sheet, không chạy Apps Script, không thử ghi Meta. MR - EDU07, 2026-10-14: cả hai đều0dòng và luồng CRM đầy đủ thành công.

Trạng thái DB khi kiểm tra:15/10 đã126/126 complete;14/10 là32/126 collecting, cooldown30phút do lỗiMeta code4 trước đó. Không kết luận số tiền toàn kỳ khớpSheet. Publication tối ưu từN+1 lần verify thành2 cho cảbatch; kiểm thử rollback khi final check lỗi.43backendtests:41pass,2Postgres-concurrency skip ở SQLiteQA.
