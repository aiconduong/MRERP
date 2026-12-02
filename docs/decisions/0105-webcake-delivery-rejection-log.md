# ADR-0105: Nhật ký đơn Webcake không vào được CRM

- Status: `Accepted`
- Date: `2026-11-23`
- Deciders: Người dùng duyệt mockup ngày 23/11/2026 ("Ổn, làm thật"): tab riêng "Nhật ký nhận đơn", ghi rõ lý do, chỉ liệt kê đơn không vào được CRM; đơn CRM đã nhận nhưng giữ theo quy định xem ở màn Đơn cần kiểm tra; trạng thái "Đã bổ sung vào CRM".
- Related source of truth: [Yêu cầu CRM](../product/crm-requirements.md), [ADR-0103](0103-webcake-webhook-buffer.md)
- Related open decision: `Không có`
- Supersedes: `Không có`
- Superseded by: `Không có`
- Status rationale: Đối chiếu Sheet và CRM của EDU ngày 19–22/11 cho thấy 59 đơn Sheet có nhưng CRM không có dấu vết nào. Hàng chờ (ADR-0103) và backend từ chối một số lượt gửi (nội dung quá 16.384 byte, sai khóa, nội dung không hợp lệ) mà không lưu lại gì, nên không thể biết đơn nào bị mất và vì sao. Webcake không gửi lại sau lỗi 4xx.

## Decision

- CRM lưu một dòng tóm tắt cho mỗi lượt Webcake gửi đơn bị từ chối (bảng `WebcakeDeliveryRejection`). Dòng tóm tắt chỉ gồm: lý do, mã HTTP, mã lỗi, kích thước, `page_id`, mã đơn, giờ đặt, mã tổ chức, Team suy ra từ page, mã trace, số lần gửi lặp. **Không** lưu tên, số điện thoại, địa chỉ, nội dung đơn hay khóa.
- Ba lý do được ghi:
  - `too_large`: nội dung vượt 16.384 byte. Hàng chờ từ chối (413), đọc phần thân chỉ để lấy tóm tắt rồi bỏ, ghi một tệp JSON tóm tắt vào volume riêng `webcake_buffer_rejected`. `crm-backend` gắn cùng volume, nhập các tệp này vào bảng khi mở nhật ký rồi xóa tệp. Không có kết nối mạng hay khóa nào mới giữa hai dịch vụ.
  - `bad_key`: backend từ chối khóa (401).
  - `invalid_request`: backend trả lỗi 4xx khác (ví dụ page không khớp cấu hình, nội dung không đọc được).
- Lỗi "sai địa chỉ webhook" không được ghi: cổng nginx chỉ mở đúng đường nhận đơn, mọi đường khác bị chặn trước khi tới CRM.
- Một đơn Webcake gửi lặp nhiều lần với cùng lý do được gộp thành một dòng (theo page, mã đơn, lý do) và tăng số lần.
- Team của dòng suy ra từ `page_id` qua page đã kết nối. Dòng không xác định được Team chỉ CEO xem.
- Trạng thái "Đã bổ sung vào CRM" được tính khi đọc: đơn cùng page và mã đơn đã có trong CRM (webhook nhận lại hoặc "Lấy đơn lịch sử"). Không sửa dòng nhật ký.
- Màn hình: tab "Nhật ký nhận đơn" trong Cấu hình kết nối › Team, cạnh Doanh số và CPQC. Chỉ CEO và Leader của Team xem. Lọc "Chưa vào CRM / Đã bổ sung vào CRM / Tất cả", chọn ngày. Mỗi dòng mở ra "Vì sao" và "Cần làm". Đầu tab hiển thị số lượt gửi, số đơn đã nhận và số đơn giữ theo quy định (dẫn sang Đơn cần kiểm tra).
- Lưu 30 ngày.

## Consequences

- Biết chính xác đơn nào bị CRM từ chối, page nào, vì sao. Đơn thiếu so với Sheet mà không có dòng nhật ký nghĩa là Webcake chưa từng gửi tới CRM.
- Chưa có nút "Lấy lại" từng đơn: khóa đọc Webcake hiện có của CRM không đọc được toàn bộ đơn EDU. Đơn thiếu được bổ sung bằng "Lấy đơn lịch sử" khi có khóa phù hợp.
- Không thay đổi giới hạn 16.384 byte ở bước này; nâng giới hạn là quyết định riêng sau khi có số liệu từ nhật ký.
- Vận hành: `compose.webcake-buffer.yaml` thêm volume `webcake_buffer_rejected` cho `webcake-buffer` và `crm-backend`; dựng lại image hàng chờ (khởi động lại vài giây, có thể mất đơn đến đúng lúc đó như các lần deploy trước); migration `0051`.

## Cập nhật 23/11/2026: đơn Webcake không gửi về CRM

- Người dùng duyệt mockup ngày 23/11 ("Ổn, làm thật"). Bằng chứng trước đó: 61/62 đơn Sheet có mà CRM không có rơi đúng vào các số đơn Webcake bị khuyết. Trong khung giờ của 161/174 số khuyết (15–23/11), cổng nhận đơn không có lượt gửi nào. Không có lượt 413/400 nào từ 10/11, nên lỗi không nằm ở giới hạn 16.384 byte.
- Người dùng chốt: trang Webcake thiếu webhook CRM là trách nhiệm của nhân sự Ads, CRM chỉ cần chỉ ra đơn bị sót.
- Webcake đánh số đơn (`display_id`) liên tục cho cả workspace. Tab "Nhật ký nhận đơn" có thêm mục **"Webcake chưa gửi"**: các số khuyết giữa số nhỏ nhất và lớn nhất CRM nhận trong ngày, trong các workspace Team đang nối, kèm khoảng giờ (giữa hai đơn kề bên) và nút chép mã để tra trên Webcake.
- Số khuyết tự chuyển "Đã bổ sung vào CRM" khi đơn đó vào CRM sau: webhook về trễ hơn 30 phút so với đơn kề sau, hoặc có trong "Lấy đơn lịch sử".
- Danh sách tính theo workspace, không theo Team, nên có thể gồm đơn của Team khác dùng chung workspace và đơn thử. Mọi CEO và Leader có Team nối workspace đó thấy cùng danh sách. Tính khi mở tab, không lưu bảng mới, không cần khóa đọc Webcake.
- Số đỏ trên tab là số đơn "Webcake chưa gửi" còn thiếu trong ngày; mục "CRM từ chối" giữ nguyên.

## Cập nhật 23/11/2026: chi tiết lượt bị từ chối

- Người dùng duyệt mockup "CRM từ chối" chi tiết ("Ổn, làm thật"): không hiển thị "chưa rõ Team"; Team hiện kèm tên workspace Webcake (ví dụ "EDU · MR Quý group"); Team, Nhân sự Ads và Camp là ba cột riêng.
- Nhật ký lưu thêm, không có thông tin khách: mã Ads trong form, đường dẫn trang (bỏ query), ID quảng cáo/chiến dịch, 4 ký tự cuối dấu vân tay SHA-256 của khóa đã dùng (không lưu khóa), tên cấu hình nếu khóa còn hoặc đã xóa, và danh sách tên trường đã gửi.
- Lượt gửi lại của cùng một nội dung được gộp thành một dòng "gửi N lần" (theo trang + mã đơn + lý do, hoặc theo đuôi khóa + kích thước + lý do trong 15 phút).
- Team của lượt bị từ chối lấy theo trang, rồi theo khóa, rồi theo mã Ads (nhân sự thuộc Team nào). Lượt không xác định được Team chỉ CEO thấy, ghi "Chưa nhận diện · Khóa lạ …xxxx".
- Webcake chỉ gửi mã workspace (số). CEO đặt tên workspace một lần ngay dưới bảng nhật ký; tên hiện ở tiêu đề Team và cột Team. Migration `0052` thêm các trường trên và bảng `WebcakeWorkspace`.

## Cập nhật 23/11/2026: lấy đơn Webcake chưa gửi về CRM

- Người dùng chốt ("Ổn, làm thật" sau mockup): đơn trong "Webcake chưa gửi" phải chọn và xử lý được như "Đơn cần kiểm tra". Nội dung đơn lấy bằng **khóa đọc Webcake** của workspace. Quyết định này thay cho ý trước đó "không cần xin khóa Webcake". Trách nhiệm gắn webhook cho trang vẫn thuộc nhân sự Ads.
- CEO hoặc Leader của Team chọn các số đơn "Chưa vào CRM" (tối đa 200) của một ngày rồi bấm "Lấy về CRM". CRM tạo một lượt "Lấy đơn lịch sử" (ADR-0098) cho ngày đó, chỉ giữ đúng các số đã chọn và nhập ngay. Đơn đi qua cùng luật với đơn webhook: hợp lệ thì vào doanh số; vướng quy định thì sang "Đơn cần kiểm tra".
- Mỗi số khuyết có tình trạng: Chưa vào CRM, Đang lấy, Đã bổ sung vào CRM, Đang xử lý, Chờ kiểm tra (kèm lý do và đường dẫn), Đã loại, Không thuộc Team, Đơn thử, Webcake không còn đơn, Chưa lấy được (kèm lý do). Số trên tab chỉ đếm số còn Chưa vào CRM, Đang lấy hoặc Chưa lấy được.
- Chỉ lấy khi khóa đọc của Team đã cài và thuộc workspace của Team; mỗi Team một lượt chạy cùng lúc. Khóa đọc nằm trong cấu hình riêng trên máy chủ, không lưu trong CSDL, không hiện trên giao diện. Ngày 23/11 khóa đang cài đọc được nhưng chỉ thấy đơn thử (0 đơn ngày 22/11), nên cần người quản trị workspace cấp khóa mới.
- Migration `0053` thêm `display_ids` cho lượt lấy lịch sử.
- Người dùng bổ sung cùng ngày: lượt "CRM từ chối" có mã đơn Webcake cũng chọn và "Lấy về CRM" được, cùng cách và cùng các tình trạng như số khuyết. Lượt không có mã đơn không lấy lại được; cần sửa webhook.
- Bổ sung 25/11 (người dùng duyệt "Sửa cả hai"): khoảng số của ngày chỉ lấy từ đơn của chính Team. Webcake không gửi mã workspace trong đơn, nên khóa Team Trend đang ghi chung mã 144218 với EDU dù trang Trend đánh số ở workspace riêng (~91.727 so với ~57.000). Trước khi sửa, một đơn Trend làm khoảng số vượt giới hạn 5.000 và cả ngày EDU báo 0 số khuyết. Số Team khác nhận trong khoảng vẫn hiện là "Không thuộc Team". Còn lại: nếu hai workspace trùng số đơn, tình trạng số khuyết có thể nhầm thành "Không thuộc Team"; sửa tận gốc cần ghi đúng mã workspace cho từng khóa Team (xem open decision).
