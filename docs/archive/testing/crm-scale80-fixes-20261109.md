# CRM: sửa ba vấn đề và kiểm thử lại 100 phiên — 09/11/2026

## Phạm vi

Chỉ backend và kiểm thử trên bản sao. Không triển khai app thật, không đổi giao diện, CPQC, tỷ giá, số đơn/doanh số hoặc lịch đồng bộ thật. Không migration dữ liệu.

So với [lượt đo trước](../../testing/crm-scale80-20261109.md): cost-details dùng cùng lựa chọn common coverage/employee overlay với Thống kê; publication bận khóa được retry có giới hạn và dispatcher phục hồi đợt ready; đường đọc campaign tái sử dụng reset, chỉ lấy các trường cần thiết. PostgreSQL trả các bộ mã–Employee UUID–Team UUID riêng biệt thay vì gửi toàn bộ JSON lịch sử nhận diện cho mỗi báo cáo. Quy tắc alias/xung đột giữ nguyên.

Cache phép quy đổi chỉ lưu tổng hợp, không lưu traces hoặc doanh số/đơn Webcake; giới hạn 512 KiB/entry, TTL 60 giây. Cache báo cáo Thống kê API trực tiếp có TTL 15 giây, cùng giới hạn kích thước; khóa còn gồm các đầu vào doanh số, shipping, trạng thái đơn, binding và phiên bản tỷ giá. Không cache báo cáo CRUD/Sheet khác qua decorator mới. Khóa gồm signature coverage, overlay, policy và phạm vi tính toán. Cache báo cáo phân quyền vẫn kiểm ERP mỗi request; key publication và response nhìn cùng snapshot REPEATABLE READ. Công bố mới tạo khóa mới, không chờ hết TTL. Cache lỗi tính lại bằng đường đọc gốc.

## Cách đo và các lượt không dùng nghiệm thu

Dùng `ops/scale80`: 100 native sessions, 8 Team, 50 Ads theo lịch rồi 80 người Reload, 80 tài khoản dùng chung/400 quan hệ, 200 campaign/người/ngày. Hai pha chính 15 phút mỗi pha, cùng giới hạn CPU/RAM như lượt trước. Meta là adapter giả lập, Webcake dùng webhook tổng hợp qua endpoint thật; không gọi nguồn bên ngoài. Driver HTTP đóng vòng, không phải 100 browser render.

Preflight đầu cache cả traces làm Redis QA 64 MiB bị OOM; đã dừng, loại khỏi kết quả và sửa chỉ cache tổng hợp có giới hạn kích thước. Lượt chẩn đoán tiếp theo công bố đủ 8 Team nhưng một probe báo cáo tháng mất 11,736 giây; đã dừng để tối ưu projection nhận diện. Các lượt này không được ghép vào soak cuối. Lượt tiếp theo đạt 24.298 request/15 phút với 3 lỗi vận chuyển nhưng p95 10,025 giây, chưa đạt; khi chuyển pha Reload, RAM Windows xuống 493 MiB và monitor dừng QA. Đã bổ sung cache báo cáo đầy đủ theo phiên bản; các kiểm thử sửa đơn, shipping, binding, tỷ giá và overlay xác nhận cache hết hiệu lực ngay. Chỉ thử lại tải khi RAM hồi phục. Controller QA cũng được sửa dùng cùng Redis DB 0 với worker, để thao tác kích lịch và bộ đếm nguồn thống nhất.

Monitor kiểm endpoint app thật khoảng 5 giây/lần, dừng riêng QA ngay nếu lỗi, quá 1,5 giây hoặc Windows còn dưới 500 MiB RAM. Tạm chặn idle sleep trong lúc đo và phục hồi khi monitor kết thúc. Không suy kiểm tra endpoint này thành bằng chứng mọi màn hình thật đều không bị ảnh hưởng bởi chia sẻ máy.

## Kết quả

Kết quả dưới đây thuộc lượt trước. Đợt tiếp theo được người dùng yêu cầu tối ưu thêm và chạy đủ 30 phút: cache quy đổi nén cả traces, giới hạn 16 MiB trước nén/512 KiB lưu; TTL 60 giây, signature vẫn đổi ngay theo publication. Cache hai endpoint campaign/cost-details tăng TTL 60 giây với cùng version/scope; Thống kê giữ 15 giây. Campaign report dùng values projection, không dựng lại reset model cho từng dòng. Driver đọc hết phản hồi theo khối thay vì giữ JSON campaign, giới hạn 384 MiB và MALLOC_ARENA_MAX=2. Regression 252 ca đạt. Tiền kiểm 60 giây/100 phiên: 2.270 request, 0 lỗi, p95 chung 4,62 giây, Thống kê khởi đầu 6,71 giây; chưa thay bằng chứng tải dài.

| Kiểm tra | Kết quả |
|---|---|
| Lịch nền 50 nhân sự, 8 Team | 8/8 collection công bố; 64,61 giây gồm đối chiếu; 0 sai lệch CPQC |
| Reload 80 nhân sự | 80/80 công bố; 431,55 giây gồm đối chiếu; 0 sai lệch CPQC, 0 nguồn bị lấy chồng |
| CPQC sau Reload | 6.300.000 VND/người; tổng 504.000.000 VND trong fixture |
| 100 phiên, pha 50 Ads | 24.331 request trong 910,61 giây; 3 lỗi vận chuyển (0,0123%); p95 11,03 giây — **không đạt 5 giây** |
| Pha 80 Reload | Đồng bộ hoàn tất nhưng bộ phát tải riêng 192 MiB bị OOM lúc 15:18:33; không có thống kê HTTP toàn pha |
| Bảo toàn dữ liệu | Hash toàn bộ trường của 441.778 CampaignDay, 16 SheetDay, 99 Order ban đầu giữ nguyên |
| Theo dõi app thật | 442 probe phiên đăng nhập, 0 lỗi, tối đa 192 ms; không đại diện mọi màn hình |

Không đạt nghiệm thu tải 30 phút. Sau khi driver dừng, HTTP QA không phản hồi trong timeout chẩn đoán dù CRM/ERP/DB/Redis không có cờ OOM; chưa đủ bằng chứng quy nguyên nhân cho ứng dụng hay bộ phát tải. Đối chiếu HTTP cuối toàn bộ ledger/doanh số chưa hoàn tất. Không dùng file đối chiếu của lượt trước làm kết quả lượt này. Feed ghi 498 ACK, 48 ACK gửi trùng và 37 lỗi vận chuyển; chưa xác nhận đầy đủ các request mất ACK đã vào inbox hay chưa.

Lúc 15:32:35 RAM Windows còn 481 MiB, monitor dừng QA theo ngưỡng bảo vệ. Tất cả dịch vụ QA đã dừng; không tiếp tục ép tải trên máy dùng chung. Monitor được bổ sung phát hiện driver thoát trước `load-done` để không để feed/lịch tiếp tục khi bài tải đã hỏng; nhánh mới chỉ kiểm tra cú pháp, chưa chạy lại toàn tải.

Regression backend: 249 ca chạy thành công trong lượt rộng, cộng 2 ca bổ sung cache publication/kích thước response đều thành công. OpenAPI validate thành công. Không build hoặc đổi frontend. Các sửa công bố và lựa chọn snapshot có bằng chứng kiểm thử; tối ưu báo cáo đã giảm lỗi so với lượt trước nhưng **chưa giải quyết xong mục tiêu hiệu năng 100 người**. Chưa triển khai thay đổi vào app thật.

Việc còn lại: chẩn đoán worker HTTP khi không phản hồi, tối ưu đường báo cáo dưới tải thay vì tăng cache mù quáng, cấp đủ RAM riêng cho driver, rồi chạy lại đủ 30 phút và đối chiếu HTTP cuối. Kết quả này chưa đủ để cam kết cấu hình VPS phục vụ 100 người.
