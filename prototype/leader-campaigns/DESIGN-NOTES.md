# Ghi chú thiết kế — Campaign của Team

## Phạm vi

Mockup độc lập được người dùng duyệt để xem và thử giao diện Leader; ghi chú này mô tả [implementation hiện tại](README.md), không chốt quyền production. MRECRM sở hữu miền campaign/chi phí nguồn; mockup không tạo nguồn dữ liệu nghiệp vụ mới. [ADR-0032](../../docs/decisions/0032-facebook-source-local.md) và [contract CRM](../../docs/architecture/crm-contract.md) hiện vẫn giới hạn lấy/xem nguồn Facebook cho CEO có CRM grant. Bộ lọc Team, liên kết nhân sự và nút lấy dữ liệu cho Leader ở đây chỉ minh họa.

## Ngôn ngữ thiết kế

Kế thừa **The Yellow Thread**, chế độ **Operate**, từ [DESIGN.md](../../DESIGN.md): thanh sản phẩm carbon, nền trắng/mineral, đường phân cách mảnh và màu vàng dành cho hành động chính hoặc lựa chọn nhân sự. Barlow Condensed tạo thứ bậc cho tiêu đề; DM Sans phục vụ đọc bảng và thao tác. Số tiền căn phải, dùng chữ số có độ rộng cố định. Bề mặt phẳng, góc điều khiển nhỏ; drawer có bóng và backdrop để thể hiện lớp chi tiết.

## Bố cục và hành vi

- Desktop: bảng dùng toàn bộ chiều ngang, không còn sidebar. Sáu nhân sự nằm trong dải chọn nhanh phía trên. Thanh công cụ giữ tìm kiếm và hai ngày trong một nhóm; nút Bộ lọc mở tài khoản, tiền tệ và sắp xếp. Khi thu lại vẫn hiện tài khoản/tiền tệ đang lọc. Điều khiển chính cao 32 px; hàng bảng có đệm dọc 8 px.
- Chọn Toàn Team hoặc một nhân sự để lọc; kết hợp tìm tên/mã campaign, tài khoản, tiền tệ và kỳ ngày. Bộ sắp xếp mặc định nhóm theo tiền tệ rồi giảm dần chi phí trong nhóm; lựa chọn còn lại sắp theo tên. Số đếm cạnh nhân sự là số campaign mẫu của người đó, không thu hẹp theo các bộ lọc khác.
- Tổng nguồn được tính trên các dòng đang lọc, tách USD và VND. Không cộng chéo tiền tệ, không áp dụng tỷ giá và không coi tổng nguồn là CPQC.
- Bấm tên campaign mở drawer bên phải: mã, nhân sự, sản phẩm, Ads/Test, tài khoản, múi giờ minh họa Asia/Manila, tổng kỳ và chi phí từng ngày cùng thanh so sánh tương đối. Drawer rộng tối đa 480 px; đóng bằng nút, Escape hoặc bấm vùng backdrop bên trái.
- Mobile từ 700 px trở xuống: tìm kiếm và nút Bộ lọc chung hàng, khoảng ngày nằm hàng kế tiếp. Bộ lọc mở dạng vùng nội tuyến; nhân sự là dải nút cuộn ngang. Bảng giữ **hai cột Campaign và Đã chi tiêu**; nhân sự/tài khoản vẫn xem được trong drawer. Tiêu đề bảng cố định khi vùng bảng cuộn dọc.
- Focus bàn phím có viền rõ; lựa chọn nhân sự dùng `aria-pressed`, phản hồi dùng vùng status, lấy dữ liệu dùng `aria-busy`. Hiệu ứng mở drawer tắt khi người dùng chọn giảm chuyển động.

## Dữ liệu và trạng thái mô phỏng

Có 12 campaign giả của sáu nhân sự Team EDU, giới hạn **01–07/10/2026**. Ngày hiển thị theo múi giờ tài khoản mẫu. Không có API nghiệp vụ, kết nối Facebook, token, backend authorization hoặc lưu trạng thái; tải lại trang khôi phục mẫu ban đầu. CSS tải font Google Fonts nên mockup không hoàn toàn ngoại tuyến.

“Thử trạng thái mockup” chọn kết quả cho lần bấm **Lấy dữ liệu** tiếp theo. Sau khoảng 900 ms, thành công khôi phục dữ liệu mẫu; rỗng thành công hiển thị không có dòng chi phí và tổng 0 theo từng tiền tệ; lỗi giữ bản mẫu trước đó với thông báo thử lại, không trình bày đó là kết quả mới. Bộ lọc không khớp có thông báo riêng. **Xóa bộ lọc** xóa lựa chọn nhân sự, tìm kiếm, tài khoản và tiền tệ; không đặt lại ngày, sắp xếp hoặc trạng thái rỗng mô phỏng. Muốn có dữ liệu lại sau trạng thái rỗng, chọn Thành công rồi bấm Lấy dữ liệu.

Đây là mô tả hành vi mockup từ mã nguồn, không phải bằng chứng nghiệm thu luồng production hoặc quyết định mở quyền Leader.

## Bổ sung Reset và cấu hình

**Điều chỉnh mới nhất:** view mặc định trở lại bảng campaign theo nhân sự. Token, Account ID và Reset đều nằm trong panel Kết nối Facebook mặc định đóng; Leader và CEO mở/đóng khi cần. Bộ chọn vai trò nằm trong Thử trạng thái mockup. Nội dung CEO-only ở mô tả cũ bên dưới là thiết kế trước, đã được thay về UX; quyền backend thật chưa thay đổi.

Nút lấy dữ liệu được đổi thành Reset trạng thái, nghĩa là lấy bản nguồn mới theo kỳ, không xóa lịch sử hoặc sửa tài sản Meta. Thanh vai trò mô phỏng có Leader, nhân sự LINHTX và CEO. Nhân sự chỉ xem mẫu của mình; CEO mở panel cấu hình token password/hiện và Ad Account ID giả. Token nhập chỉ tồn tại trong ô nhập, được xóa khi đóng panel, đổi vai trò hoặc kiểm tra mô phỏng; không có request hay persistence. Kế hoạch backend thật và giới hạn quyền hiện tại ghi trong README của mockup.
