# Quản lý đơn hàng — bản duyệt rút gọn

## Vòng duyệt nhóm — 11/11/2026

`index.html` hiện là bản gom nhóm. 104 đơn chờ thành 4 nhóm; 100 đơn cùng nguồn/cặp nhân sự/thời gian được duyệt một lần. Page khác, campaign khác, phiên bản nhận diện khác hoặc tập lỗi khác không bị gộp chung. Hai nhãn vẫn là **Lệch nhân sự Ads** và **Nghi trùng đơn**. Nghi trùng chỉ gom trong cùng khách/sản phẩm/combo/ngày và cùng đơn gốc, không gom mọi đơn có cùng tiền.

- Căn cứ: campaign, số Ads, page, radio, ngày/giờ, phiên bản; nghi trùng thêm đơn gốc, khách/SĐT mẫu, combo, tiền, thời điểm đặt.
- Có danh sách chọn/bỏ chọn từng đơn, phân trang 10 dòng. Nút xác nhận ghi rõ số đơn, xem trước tác động tiền và nhân sự. Chỉ các ID đã chọn, không tự duyệt đơn đến sau.
- Lý do có sẵn; ghi chú tùy chọn, bắt buộc nếu chọn Khác. Đổi nhóm không mất nội dung đang nhập (trong cùng phiên trang; tải lại thì bản demo đặt lại).
- Đơn hai lỗi: chọn loại trùng thì không cần chọn người; giữ đơn thì cần chốt người, xác nhận một lần. Không chạm đơn gốc.
- Có Lịch sử xử lý và tìm theo mã đơn đã loại. Tổng tab Đơn hàng tính theo kết quả lọc; tìm trong hàng chờ tìm nhóm chứa đơn phù hợp, số đơn hiển thị là toàn nhóm.
- Mô hình giả lập kiểm lại trạng thái, phiên bản, căn cứ và phạm vi nhóm trước khi ghi cả lô. Một đơn thay đổi làm từ chối lô; không ghi nửa lô. Khóa chống trùng gồm workspace/page/mã đơn; phát lại quyết định không ghi lần hai.

Kiểm tra `node prototype/webcake-attribution/check.cjs`: tự cộng/radio, 100 đơn một nhóm, nhiều ad cùng campaign, page khác tách nhóm, chọn 99/100, phiên bản cũ, chèn đơn ngoài nhóm, hai lỗi, loại trùng/lịch sử, phát lại và bảo toàn đơn cũ đều đạt trên mô hình giả lập. Thử trình duyệt: giữ nháp khi đổi nhóm; xác nhận 99 đơn thêm 34.808.400 VND; đơn bỏ chọn còn chờ; loại BOTH-001 thêm 0; tìm lại trong lịch sử; tìm ADS-002 chỉ hiện tổng 1 đơn/351.600 VND.

Các mốc giờ, danh tính, khách, số tiền, tham chiếu Meta/ERP đều giả lập. **Chưa xác minh API thật, chưa triển khai backend, chưa sửa app/VPS hay dữ liệu thật.** Phân quyền người duyệt, giao dịch database và xác thực nguồn phải kiểm thử riêng khi triển khai. Quyết định nhóm không tạo quy tắc tự phân bổ mọi đơn tương lai hoặc đổi người sở hữu page.

## Bản cập nhật theo phản hồi

`index.html` là bản duyệt mới: không có màn hình đối chiếu riêng. Đơn Ads/radio cùng người tự ghi doanh số; thiếu ID dùng radio hợp lệ. **Cần kiểm tra** dùng đúng hai nhãn **Lệch nhân sự Ads** và **Nghi trùng đơn**. Một đơn có thể mang cả hai nhãn, phải xử lý hết trước khi ghi tiền. Gửi lại không cộng trùng; đơn đã ghi không bị đổi. Các lỗi nguồn/quyền/ID không hợp lệ vẫn phải giữ kiểm tra kỹ thuật theo luồng hiện có, không coi là thiếu ID để tự cộng.

Đơn mẫu đã khớp được tự ghi ngay khi mở. Ba dòng chờ minh họa lệch người, nghi trùng và cả hai. Xử lý ngay trong dòng ở luồng Quản lý đơn hàng. Bộ điều khiển thử được thu gọn ở cuối bảng. `cases.html` giữ 32 tình huống kỹ thuật của vòng đầu, **không phải giao diện vận hành được đề xuất nữa**.

Build HTML: `python prototype/webcake-attribution/build.py`. Test: `node prototype/webcake-attribution/check.cjs`. Đã kiểm tự cộng, fallback radio, hai cờ xử lý theo cả hai thứ tự, loại trùng, gửi lại và bảo vệ đơn cũ. Chưa triển khai backend/VPS.

## Bản tình huống kỹ thuật của vòng đầu

Mở `index.html` trực tiếp hoặc qua máy chủ HTTP local. File tự chứa CSS/JavaScript, không gọi API, không dùng credential hoặc ghi dữ liệu thật. Tất cả mã đơn, ID và số tiền là dữ liệu mô phỏng. Giao diện mở tại **Đơn hàng → Cần kiểm tra**, không tạo thêm màn hình cấu hình kết nối.

## Thao tác thử

- Chọn trạng thái hoặc tìm đơn/nhân sự/sản phẩm.
- Bấm **Đối chiếu** để xem quảng cáo cạnh radio_input_3.
- Dùng **Thử tình huống** để chọn đủ 32 tình huống.
- Ca lệch nhân sự: chọn người, nhập căn cứ, xác nhận bản thử. Ca lỗi nguồn/phạm vi/định danh không được xác nhận bằng thao tác này.
- **Thử gửi lại đơn** cho thấy số đơn và tiền không tăng lần hai.
- **Đặt lại bản thử** xóa mọi thao tác mô phỏng.

## Các tình huống

| # | Tình huống | Kết quả đề xuất |
|---|---|---|
| 1 | Ads và radio cùng người | Khớp; chỉ ghi một đơn |
| 2 | Ads khác radio | Chờ kiểm tra hai căn cứ |
| 3 | Thiếu cả Ad ID và Campaign ID | Giữ radio hợp lệ trong Team |
| 4 | Chỉ Campaign ID | Đối chiếu campaign; không tuyên bố đã kiểm ad |
| 5 | Chỉ Ad ID | Tra campaign cha đã xác minh rồi đối chiếu radio |
| 6 | Ad không thuộc campaign gửi về | Chờ sửa nguồn |
| 7 | ID chưa tìm thấy | Chờ xác minh, không coi là thiếu ID |
| 8 | ID sai định dạng / biến mẫu còn nguyên | Chờ sửa tham số nguồn |
| 9 | Một tham số có hai ID khác nhau | Không tự chọn một giá trị |
| 10 | utm_id khác utm_campaign | Giữ kiểm tra nếu cả hai được cấu hình là Campaign ID |
| 11 | Campaign chưa gắn nhân sự | Chờ xác minh liên kết UUID |
| 12 | Mã campaign mơ hồ, nhiều người | Không đoán theo tên |
| 13 | Quảng cáo ngoài Team | Chặn, che thông tin ngoài phạm vi |
| 14 | Nhân sự không còn hợp lệ | Kiểm tra tình trạng và thời điểm đơn |
| 15 | Campaign đổi người qua thời gian | Dùng lịch sử tại thời điểm đơn; mơ hồ thì chờ |
| 16 | Radio trống, IDs hợp lệ | Đề xuất chờ kiểm tra trước khi xác nhận |
| 17 | Radio không có trong ERP | Không ghép gần giống |
| 18 | radio_input_3 khác trường ads cũ | Giữ cả bằng chứng và chờ kiểm tra |
| 19 | Không ID, không radio | Không suy từ sản phẩm/page |
| 20 | Không ID, radio ngoài Team | Không dùng fallback ngoài phạm vi |
| 21 | Nguồn/ERP tạm lỗi | Chờ; không hạ cấp lỗi thành thiếu ID |
| 22 | Nhiều ads trong cùng campaign | Cùng người, mỗi đơn tính một lần |
| 23 | Cùng sản phẩm/page, khác campaign/người | Nhận diện riêng theo đơn |
| 24 | Khách mua khác sản phẩm quảng cáo | Sản phẩm mua theo Webcake; người theo nguồn đã đối chiếu |
| 25 | Đơn cũ đã cộng nhưng nay phát hiện lệch | Cảnh báo, giữ nguyên người/tiền |
| 26 | Cùng đơn gửi lại | Không cộng thêm |
| 27 | Cùng đơn gửi lại, nội dung thay đổi | Giữ bản cũ, lưu mâu thuẫn |
| 28 | Có khả năng chồng doanh số Sheet | Chờ đối soát, không cộng chồng |
| 29 | Thiếu định danh đơn nguồn | Chưa đủ căn cứ chống trùng, giữ chờ |
| 30 | Cùng đơn qua webhook và lấy lịch sử | Một định danh, một khoản doanh số |
| 31 | Nhiều dấu vết quảng cáo khác người | Chưa chốt first-click/last-click; chờ kiểm tra |
| 32 | Cùng mã hiển thị ở page khác nhau | Không loại trùng chỉ dựa vào mã hiển thị |

## Phạm vi duyệt

Đã chốt: thêm đối chiếu Ads/radio; thiếu ID giữ radio hợp lệ; lệch báo kiểm tra; không đổi đơn cũ; không cộng trùng. Cách xử lý khi đủ ID nhưng thiếu radio, người được duyệt và quy tắc nhiều lượt click vẫn là đề xuất trong mockup, chưa trở thành policy production. Mockup không chứng minh API Meta hoạt động hoặc tính đúng xác thực/quyền server.

UTM là dữ liệu từ URL có thể bị sửa hoặc chuyển tiếp. Kiểm được Ad ID thuộc campaign không đồng nghĩa chứng minh khách đã click quảng cáo đó. Không gọi trạng thái này là xác thực lượt click. Không dùng tên sản phẩm làm khóa nhận diện người, không giả định mỗi campaign chỉ có một ad.

Khi triển khai backend sau duyệt, phải kiểm tra cả nhiều cờ đồng thời (ví dụ lệch radio và nghi trùng), thời gian đơn/múi giờ, danh tính UUID và lịch sử campaign, phạm vi nguồn Team, retry/đồng thời/phiên bản stale, chống chồng Sheet và phân quyền trực tiếp. Nguồn page cấp Team phải tách khỏi attribution từng đơn; không đổi binding cũ khiến lịch sử bị phân bổ lại. Cần ADR và contract trước thay dữ liệu/luồng production.

Kiểm tra bản thử: `node prototype/webcake-attribution/check.cjs`. Đây là kiểm tra các trạng thái giả lập, không thay test backend hoặc nghiệm thu dữ liệu thật.
