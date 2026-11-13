# Webcake webhook → Thống kê local — QA 04/11/2026

## Giá nguồn 350.000 VND — webhook thật #007

Sau khi đổi Tracking của form_3 từ giá trị chuyển đổi 10000 thành 350000 VND và xuất bản lại, người dùng đặt TEST PRICE 350K. (tên nguồn có dấu chấm cuối). Gateway nhận POST thật lúc 14:51:17 ngày 04/11/2026 Việt Nam, trace 0c3d52b10d156a08837438b9d7eceb4b, trả 202 trong 0,028 giây. Payload #007: inserted_at=2026-11-04 14:51:15, status=New form, total_price=350000, shipping_fee=0; currency thiếu, dùng tiền tệ VND đã xác minh của binding trang.

Inbox 57cfc666-52b5-4778-91bd-008426775191 được nhận lúc 07:51:17.770625 UTC và xử lý accepted lúc 07:51:17.893696 UTC (khoảng 0,123 giây). Không sửa giá trong CRM. Tab Thống kê đang có ban đầu hiển thị 3/30000, sau đó tự đổi thành 4/380000 ở tổng kỳ và ngày 04/11 của LINHTX, không reload hoặc bấm Làm mới. Không đo được độ trễ màn hình từ chính thời điểm POST vì kiểm tra sau khi người dùng đặt.

Replay kỹ thuật đúng payload đã nhận hai lần qua Django APIClient và route có xác thực: cả hai HTTP 200, duplicate=true, accepted, cùng receipt; receive_count=3, ledger vẫn 4 đơn/380000 VND. Trace price-350k-replay-1/2. Đây là kiểm chứng chống trùng tại CRM, không phải bằng chứng Webcake tự gửi lại qua Internet. Không gọi API đọc danh sách Webcake trong lần kiểm tra. Ảnh: output/webcake-webhook/price-007-statistics.png.

## Phạm vi

Trang LINHTX đã được duyệt, hai đơn cũ #002/#003 giá nguồn 10.000 VND/đơn. Không tạo đơn mới bên ngoài thay người dùng. Không đổi CPQC hoặc ghi tiền thử 350.000 VND.

## Kết quả đã chứng minh

- Đã đọc UI Webcake đúng page ID và sự kiện Hoàn thành form, tất cả form. Cấu hình API POST JSON hiện có giữ endpoint/key, thêm mapping total_price và shipping_fee. Cuối kiểm tra allow_send_draft_form=false, only_send_draft_form=false.
- Đã sao lưu CRM bằng pg_dump trước migration 0027, lưu config private và tag image cũ. Không reset DB.
- Backend/worker inbox và frontend version polling triển khai local. Inbox unique tổ chức/trang/display ID; khóa ghi chung với pull. Worker không mount token Webcake, nhưng chưa bật công bố vì chưa thu được payload thật.
- 35 tests PostgreSQL đạt: replay, hai đơn cùng điện thoại, đồng thời 4 request chỉ một inbox, giá mâu thuẫn, draft, giá không hợp lệ, mất quyền và retry, replay hai đơn đã pull giữ nguyên PK/revision/tiền, webhook rồi pull cùng định danh không tạo thêm ledger, scope/version/redaction. Đây là dữ liệu giả trong QA riêng, không phải bằng chứng Webcake gửi thật.
- Frontend npm run build đạt. Trình duyệt trên bảng Thống kê thật gọi GET reports/webcake-version/ mỗi 2 giây, server trả 200. Số liệu vẫn 2 đơn / 20.000 VND. Chưa đo cập nhật bảng sau webhook thật.

## Chưa nghiệm thu / bằng chứng chặn

Hai lượt thao tác Đồng bộ lại 2 đơn trong Webcake báo thành công, nhưng không xuất hiện POST mới ở gateway và inbox vẫn 0. Kết quả partner_service_results của nguồn vẫn giữ updated_at 09:25 và 09:39; không được dùng thông báo xanh làm chứng cứ giao nhận. Có thử bật allow_send_draft_form chỉ trong chế độ capture để kiểm tra giả thuyết lọc; vẫn không có POST, đã trả về false. GET chẩn đoán tới URL tunnel có vào gateway và bị chặn 403 đúng quy tắc chỉ cho POST.

Chưa xác minh ngày/múi giờ, kiểu status, giá và shipping_fee của webhook thật. Cấu hình source_timezone=UTC hiện chỉ là giá trị chuẩn bị, **không được coi đã chứng minh**; publish_enabled=false chặn sử dụng. Cần một lượt gửi form mới hoặc cơ chế gửi lại API thực sự từ Webcake để thu dữ liệu, đối chiếu hai đơn cũ, kiểm tra không trùng và bật công bố. Không chuyển sang lấy giá bằng token phiên để che việc webhook chưa hoạt động.

## Trạng thái bàn giao

- Bảng bình thường vẫn giữ baseline 2 / 20.000; pull đang giữ nguyên trong lúc webhook chưa nghiệm thu.
- Cần xác minh webhook thật trước khi tắt pull và tuyên bố không phụ thuộc token đăng nhập.
- Người dùng đã được hỏi đặt một đơn thử mới để xác minh đường gửi. Chưa được tuyên bố đặt mới sẽ tự cộng thành công trước bằng chứng.

## Bổ sung trang 05 — 04/11/2026

Người dùng yêu cầu gắn trang f2df61bd-de06-41a4-ae89-e10f5ec59fbe với LINHTX. Kiểm tra trực tiếp UI: trước sửa mục Kết nối trống; đã gắn Hoàn thành form / Tất cả form / CRM - LINHTX - Test. Chi tiết đơn #004 trên Webcake ghi 14:13, tổng tiền 10.000 VND, ship 0. Chưa tìm thấy đơn 350.000 VND trên trang này; không sửa ép giá để khớp lời mô tả.

Receiver bổ sung danh sách page được ghim trên server, định tuyến theo URL chính xác, giữ binding trang 02. Worker chọn cấu hình theo page của inbox, không tin nhân sự từ payload. 36 kiểm thử SQLite: 35 đạt, 1 concurrency PostgreSQL bỏ qua; kiểm thử mới cùng mã đơn ở hai trang giữ hai định danh, gửi lặp không tăng tiền. Không dùng kết quả này thay nghiệm thu webhook thật.

Đã sao lưu DB/config tại backups/webcake-page05-20261104 trước triển khai receiver/worker. Không migration, không reset, không đổi CPQC. Trang bổ sung vẫn capture-only cho đến khi xác minh payload. Thao tác Đồng bộ lại #004 sau gắn cấu hình báo thành công nhưng gateway không nhận POST, inbox 0; bảng vẫn 2 đơn / 20.000 VND. Đã yêu cầu một lượt đặt mới sau khi kết nối được gắn để kiểm chứng sự kiện thật. Chưa nghiệm thu webhook hoặc tự cập nhật tiền; không gọi API danh sách trong lượt kiểm tra này.

### Tunnel và lượt đặt mới 14:25

Người dùng đã đặt TEST WEBHOOK 350K (#005). UI chi tiết của Webcake vẫn ghi tổng tiền 10.000 VND, ship 0; text giá trên thiết kế trang là 350.000. Chưa sửa giá nguồn hoặc ghi 350.000 vào CRM. Cần xử lý riêng việc giá hiển thị không tương ứng giá đơn nguồn.

Kiểm tra URL cũ bằng curl gặp DNS không phân giải; log cloudflared liên tục control stream failure/context canceled. Khởi động lại tunnel lúc 14:26, nhận URL mới; GET đường nhận trả 403 và xuất hiện gateway, đúng chính sách chỉ POST. Đã cập nhật URL mới vào cấu hình API Webcake qua UI, lưu cả liên kết và form config, giữ header/mapping. Thử gửi lại #005 sau cập nhật vẫn không có POST/inbox. Không kết luận nút Đồng bộ lại đã giao webhook. Đã yêu cầu thử sự kiện đặt mới sau sửa URL; chưa nhận được bằng chứng lượt đó. Quick tunnel local có thể đổi URL/mất kết nối, chưa phải địa chỉ vận hành ổn định.

## Webhook thật #006 và công bố — 04/11/2026

Gateway nhận POST thật từ lượt người dùng đặt TEST WEBHOOK LIVE lúc 14:34:12 Việt Nam, trả 202 trong 0,036 giây, trace cdd431d077338ae3d2146d66c1a05217. Inbox #006 đúng page f2df61bd-de06-41a4-ae89-e10f5ec59fbe; payload inserted_at=2026-11-04 14:34:10, status=New form, total_price=10000, shipping_fee=0, không có currency. Đối chiếu ngày giờ và tên đơn trên UI Webcake. Đây là webhook thật, không gọi API đọc danh sách để chứng minh giao nhận.

Sau xác minh, bật publish_enabled cho page bổ sung và source_timezone=Asia/Ho_Chi_Minh. Worker tự chấp nhận lúc 14:35:04.840829, không ép DB state. Khoảng chờ 53 giây là chờ mở công bố trong lần nghiệm thu, không phải số đo vận hành thông thường. Ngày báo cáo 04/11, thêm 1 đơn/10.000 VND, tổng LINHTX 3 đơn/30.000 VND gồm #002, #003, #006. Tab Thống kê sẵn có hiển thị tổng này khi quay lại, không bấm Làm mới; chưa đo độ trễ trên tab liên tục ở foreground từ trước POST. Ảnh output/webcake-webhook/live-006-statistics.png.

Thao tác Đồng bộ lại #006 trên Webcake báo thành công nhưng không có POST thứ hai, receive_count vẫn 1. Để kiểm tra riêng idempotency, phát lại đúng payload inbox hai lần qua Django APIClient vào route có xác thực của local CRM: cả hai trả 200/duplicate=true/accepted; cùng một inbox receive_count=3, ledger vẫn 3 đơn/30.000 VND. Hai lượt này có trace verified-payload-replay-1/2, là replay kỹ thuật, KHÔNG phải Webcake gửi thật. Đường gửi lại từ UI nhà cung cấp chưa nghiệm thu.

Đã tắt enabled của pull và dừng container webcake-sync; worker webhook tiếp tục chạy không mount token Webcake. Giữ hai đơn cũ và lịch sử. Backup config trước bật/tắt nằm trong backups/webcake-page05-20261104; ghi audit enable_verified_page. URL vẫn quick tunnel và trang vẫn preview, chưa bảo đảm vận hành lâu dài. Chênh giá hiển thị 350.000 với đơn nguồn 10.000 còn riêng, không tự nâng tiền webhook.
