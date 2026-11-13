# Mockup báo cáo Ads theo khoảng ngày

Mockup nâng cấp ngày 10/10/2026 sau khi người dùng xác nhận Leader/Kế toán chọn xem gộp. Giữ đủ bốn chỉ số cùng lúc; chưa thay báo cáo CRM hiện tại.

- Bốn dòng mỗi người: CPQC, Doanh thu, Số đơn, %CPQC.
- Xem 7 ngày, chuyển khoảng trước/sau hoặc chọn khoảng trực tiếp. Mobile mở mặc định 3 ngày. Có lựa chọn đủ 30 ngày.
- Dropdown Team/nhân sự; đổi Team đặt lại nhân sự. Tổng luôn tính kỳ 30 ngày đang chọn và các nhân sự được lọc.
- Mật độ Gọn (28 px/dòng desktop) hoặc Thoáng (36 px). Bảng lên cao hơn; tên, chỉ số, tổng kỳ và nhóm tổng cộng giữ cố định khi cuộn trên desktop.
- Bấm tên nhân sự để đánh dấu cả bốn dòng, bấm lại để bỏ. Đổi khoảng ngày giữ đánh dấu; lọc ra ngoài phạm vi bỏ đánh dấu.
- Ngày có thứ trong tuần; cuối tuần dùng sắc nền riêng, không biểu thị hiệu suất.
- Toàn màn hình trong ứng dụng, thoát bằng nút hoặc Escape.
- 18 nhân sự giả, ba Team, kỳ mẫu 01–30/10 và 01–30/11. Không gọi kỳ 30 ngày tháng 10 là đủ tháng lịch. Không API, không database, không ghi vào dữ liệu CRM.
- “Doanh thu” mô phỏng nhãn Sheet, không khẳng định là tiền thực nhận. %CPQC bằng tổng CPQC/tổng doanh thu.
- Bộ lọc và mật độ lưu trong URL để tải lại được. Đánh dấu nhân sự chỉ tồn tại trong trang hiện tại.
- Mobile giữ tên cố định, các cột còn lại cuộn ngang trong bảng; đây là mockup ưu tiên desktop.

## Màu theo ảnh Sheet chi phí

- Người dùng yêu cầu căn cứ ảnh Sheet hiện có. Ảnh thể hiện phân mức bằng màu chữ ở dòng %CPQC, ba chỉ số còn lại chữ đen; tổng doanh thu nền vàng. Không tự đặt mục tiêu doanh thu, số đơn hay ngân sách để đánh giá ba chỉ số đó.
- Mốc mô phỏng suy từ các giá trị đã tô màu trong ảnh: đến 30% xanh dương; trên 30% đến 33% cam; trên 33% đỏ. Đây chưa phải công thức định dạng có điều kiện được xác minh từ workbook. So mức sau khi làm tròn hai chữ số như số hiển thị.
- Dòng %CPQC nền xanh nhạt; chữ có độ tương phản đo được 6,86 / 5,04 / 5,57 tương ứng xanh/cam/đỏ. Tên truy cập và nội dung khi bấm bổ sung ý nghĩa ngoài màu sắc.
- Bấm tỷ lệ để xem người/ngày, mức và phép tính CPQC ÷ doanh thu. Đánh dấu nhân sự không ghi đè màu phân mức.

Serve thư mục `prototype` bằng HTTP local, mở `/crm-ads-week-demo/`.
- Theo yêu cầu tiếp theo: bỏ nút “Ô đỏ tiếp theo” và chú giải mức màu phía trên bảng; giữ màu số liệu và thao tác bấm tỷ lệ.
