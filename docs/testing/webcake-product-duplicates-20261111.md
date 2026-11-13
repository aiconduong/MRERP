# Trùng điện thoại theo sản phẩm — 11/11/2026

## Nguyên nhân và sửa đổi

Luồng EDU cũ thấy `product_unidentified` thì đối chiếu mọi đơn cùng điện thoại/ngày, kể cả khác sản phẩm. Payload đã có tên sản phẩm trong `fields.radio.radio_input_2` nhưng bước kiểm tra trùng chưa dùng trường này.

`webcake_duplicates.py` dùng bằng chứng sản phẩm của profile sách: trường product hoặc radio_input_2 đã kiểm chứng, hỗ trợ cấu trúc radio lồng và phẳng; chuẩn hóa Unicode, khoảng trắng, hoa/thường. Nhãn lựa chọn combo chung không là định danh sản phẩm. Trường mâu thuẫn hoặc chưa rõ không đủ bằng chứng kết luận trùng. Không đổi giá, sản phẩm báo cáo hoặc phép mapping campaign.

Blacklist vẫn độc lập. Giữ phạm vi ngày nguồn và tổ chức hiện hành; khóa xử lý đồng thời theo khách/ngày giữ nguyên. Cùng mã đơn/page vẫn chống gửi lại riêng. Các quyết định giữ/loại trước đó không bị ghi đè.

## Kiểm thử

- PostgreSQL QA riêng: 115 test thuộc team mapping, blacklist, webhook, history, dynamic pages và review filters đạt.
- Bao gồm khác sản phẩm cùng số/cùng ngày, khác page, cùng sản phẩm khác combo/giá, field phẳng/lồng, sản phẩm chưa rõ, blacklist, gửi lại và xử lý đồng thời.
- Bài đồng thời: hai sản phẩm khác nhau được chấp nhận; cặp cùng sản phẩm được giữ kiểm tra; xử lý lại không tăng số đơn.
- Không tạo đơn trên landing page thật, không truy cập Sheet/Apps Script.

## Triển khai và phục hồi VPS

- Sao lưu database/cấu hình tại `product-dedup-20261111`; không migration.
- Image API và hai worker Webcake: `mrecrm-vps:product-dedup-20261111`, kế thừa image live `review-conclusions-20261111` và chỉ thay hai module liên quan.
- Frontend, Facebook reader, worker CPQC và Beat không được triển khai lại trong đợt này.
- Dùng API review có xác thực MRE0, action retry, version và lý do audit; không sửa DB ép accepted hoặc tạo payload giả.
- 13 đơn được xác minh khác sản phẩm và đã xử lý lại thành công: 51755, 51757, 51762, 51763, 51768, 51770, 51772, 51779, 51781, 51783, 51791, 51841, 51850. Mỗi đơn có đúng một SourceOrder, ReportOrder và Order. 21 đơn trùng cùng sản phẩm vẫn chờ.
- Hash toàn bộ 221 Order và 171 ReportOrder có trước triển khai không đổi. Kiểm tra sau có 235/185 bản ghi, gồm 13 đơn phục hồi và một đơn mới ngoài đợt phục hồi; không dùng tổng tăng toàn DB để quy kết tất cả cho đợt này.
- Tỷ giá thực tế đang lưu trên VPS là **400 VND/PHP**, phiên bản 1, ngày 11/11. Đợt này không thay tỷ giá. Tổng 13 đơn gồm ship: LUYENEDU 9 đơn / 3.380.400đ; DIEPEDU 2 / 703.200đ; TRUONGEDU 1 / 351.600đ; VIETEDU 1 / 351.600đ. Tổng bổ sung 4.786.800đ.
- Ví dụ hai sản phẩm khác nhau của LUYENEDU: 51755 = 799 + 80 PHP, 351.600đ; 51757 = 1.399 + 0 PHP, 559.600đ. Cả hai được ghi nhận, không thuộc blacklist tại thời điểm xử lý.
- API Thống kê ngày 11/11 đã trả nguồn Webcake và phiên bản mới: 151 đơn / 66.243.600đ tại mốc kiểm tra; số tổng có thể tăng khi nhận đơn mới. Các đơn phục hồi đều công bố cùng ngày nguồn 11/11.

## Giới hạn

Khớp sản phẩm ở đây dùng tên nguồn đã chuẩn hóa chính xác, không tự gộp tên gần giống. Giữ phạm vi cùng ngày đã chốt trước đó, chưa mở sang toàn lịch sử. Test gửi lại/đồng thời là QA kỹ thuật; không tuyên bố đã yêu cầu Webcake giao lại các đơn thật trong đợt này.
