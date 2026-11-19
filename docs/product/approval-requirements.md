# Yêu cầu chính thức (Approval) — yêu cầu nghiệp vụ

- Trạng thái: **Đã chốt** theo [ADR-0093](../decisions/0093-official-request-approval.md) (Accepted 19/11/2026).
- Product sở hữu: MRERP Core, module `approval_domain`, mục "Yêu cầu" trong menu ERP.
- Contract và quyền: [approval-contract.md](../architecture/approval-contract.md). Nghiệm thu: [approval-acceptance.md](../testing/approval-acceptance.md).

## 1. Mục đích

Mọi Team gửi đề nghị chi tiền, phê duyệt thanh toán, trình ký và yêu cầu khác trong ERP. Mỗi yêu cầu đi qua một đường duyệt rõ ràng, có bằng chứng, được nhắc hạn và được lưu trữ cho nhóm tài chính.

## 2. Ai làm gì

| Vai | Làm được |
|---|---|
| Bất kỳ ai đăng nhập ERP, kể cả CEO và Admin | Tạo yêu cầu; trình lại hoặc huỷ yêu cầu của mình |
| Leader của Team người tạo | Xác nhận bước 1 (cố định, không đổi được) |
| Thủ quỹ (tối đa 2 người) | Kiểm tra bước 2, đồng ý xuất tiền |
| Kế toán thanh toán (phải có chức danh "Kế toán") | Duyệt thay bước Thủ quỹ |
| CEO | Đồng ý bước 3; uỷ quyền trong ngày cho người khác duyệt thay |
| Trợ lý | Luôn duyệt được bước CEO; đường duyệt ghi rõ tên người duyệt |
| Kế toán trưởng (phải có chức danh "Kế toán") | Duyệt cuối bước 4 |
| CEO và Admin (superuser ERP) | Chọn Thủ quỹ, Kế toán thanh toán, Kế toán trưởng, Trợ lý; sửa danh mục loại tài nguyên |
| Thủ quỹ, Kế toán thanh toán, Kế toán trưởng, CEO, Admin | Xem Lưu trữ |

Mỗi người gắn với một tài khoản đăng nhập ERP. Mọi thao tác được ghi theo tài khoản đó.

## 3. Form theo loại

| Loại | Trường |
|---|---|
| Đề nghị chi tiền | Nhóm (Nhu yếu phẩm, Thiết bị, Tài nguyên). Nếu là Tài nguyên: loại tài nguyên và số lượng. Số tiền, ngày cần thanh toán, mức độ, nội dung, bằng chứng |
| Phê duyệt thanh toán (đã mua) | Nhóm (kèm loại và số lượng nếu là tài nguyên), số tiền, hoá đơn hoặc chứng từ, ghi chú tuỳ chọn. Không có ngày cần, mức độ hay mô tả |
| Trình ký, Khác | Nội dung, tệp, ngày cần xử lý, mức độ |

Ghi chú:
- Mức độ: Quan trọng (đỏ), Gần gấp (vàng), Bình thường (xanh).
- Deadline chỉ chọn ngày, không chọn giờ.
- Tiêu đề tự sinh, ví dụ "ChatGPT × 3".
- Bằng chứng: ít nhất 1 tệp, tối đa 5 tệp mỗi lần trình, mỗi tệp tối đa 20 MB.
- Kho của Team trong ASSETCONTROL: giai đoạn 1 hiện "chưa kết nối"; giai đoạn 2 chờ OD-32.

## 4. Luồng

1. Người tạo gửi yêu cầu. ERP báo cả luồng: "yêu cầu mới" kèm ngày cần.
2. **Leader xác nhận.** Bỏ qua khi người tạo là Leader của Team đó, không thuộc Team nào, hoặc là CEO/Admin.
3. **Thủ quỹ kiểm tra** (một trong hai Thủ quỹ), hoặc Kế toán thanh toán duyệt thay.
4. **CEO đồng ý**, hoặc Trợ lý, hoặc người đang nhận uỷ quyền của CEO trong ngày. Bỏ qua khi người tạo là CEO/Admin.
5. **Kế toán trưởng duyệt cuối.**

Luật chung:
- Mỗi bước chỉ có hai lựa chọn: **Đồng ý** hoặc **Từ chối**. Từ chối bắt buộc ghi lý do.
- Mỗi người chỉ quyết **một lần** cho mỗi lần trình; đã quyết thì không đổi được.
- **Từ chối không kết thúc yêu cầu.** Người tạo có hai cách xử lý:
  - bổ sung rồi trình lại: tạo lần trình mới, yêu cầu về đúng người đã từ chối, các bước đã đồng ý giữ nguyên;
  - tự bấm "Huỷ yêu cầu".
- Không ai duyệt yêu cầu do chính mình tạo, và không ai duyệt hai bước của cùng một yêu cầu. Vì vậy khi một Thủ quỹ đang nhận uỷ quyền của CEO, bước Thủ quỹ hôm đó do Thủ quỹ còn lại hoặc Kế toán thanh toán duyệt.
- Nếu người tạo là người duy nhất giữ vị trí của một bước, bước đó được ghi "bỏ qua".
- Khi một vị trí cần cho luồng đang trống, người tạo không gửi được và ERP báo rõ vị trí còn thiếu.

## 5. Hạn và nhắc

- **Giờ làm việc (đã chốt 19/11/2026):** thứ 2 đến thứ 7, 08:00–12:00 và 13:30–17:30; bỏ ngày lễ trong lịch nghỉ của ERP.
- **Hạn duyệt:** cả luồng xong trong 8 giờ làm việc. Thời gian chờ người tạo bổ sung không tính.
- **Nhắc:** cứ mỗi 2 giờ làm việc, nhắc người đang giữ bước. Quá 8 giờ làm việc thì báo CEO một lần. Tới ngày cần mà chưa xong thì báo người đang giữ.
- **Kênh:** chuông thông báo ERP. WhatsApp bắt buộc theo yêu cầu, nhưng kênh gửi còn chờ OD-30; mã đã có chỗ gắn và đang tắt.

## 6. Lưu trữ

- Lịch có ba chế độ Ngày / Tháng / Năm. Mỗi ô ngày hiện số yêu cầu và chấm trạng thái.
- Dải tổng hợp theo loại yêu cầu (số yêu cầu và tổng tiền); bấm vào để lọc. Kèm tổng theo nhóm và số lượng theo loại tài nguyên.
- Tìm theo mã, nội dung, người tạo hoặc tên tệp; lọc theo trạng thái.
- Bấm một yêu cầu thì mở popup gồm: những gì nhân sự đã điền, nội dung và các lần bổ sung, ảnh bằng chứng (bấm để phóng to), đường duyệt.
- Có nút tải .zip bằng chứng của kỳ đang xem.
- Không xoá yêu cầu hay tệp.

## 7. Ngoài phạm vi bản đầu

- Gửi WhatsApp thật (OD-30).
- Đọc kho tài nguyên từ ASSETCONTROL (OD-32).
- Object storage cho tệp (OD-14).
- Ngân sách và hạn mức chi.
