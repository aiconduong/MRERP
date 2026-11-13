# ADR-0046 — Tài liệu chỉ dùng link và chọn người duyệt nghỉ

- Trạng thái: **Accepted**, yêu cầu trực tiếp ngày 23/10/2026.
- Ownership: Documents và Leave thuộc MRERP.

## Tài liệu

Chỉ phát hành liên kết HTTPS; từ chối file và upload version ở server. Giữ thư mục, metadata, quyền xem và archive/restore link. Xóa cứng đúng 12 tài liệu dạng file hiện có cùng version, metadata file và bytes trong media; giữ nguyên 26 link. Đây là xử lý dữ liệu local một lần có snapshot/audit và đối chiếu UUID/checksum, không xóa backup hay file của module khác. Thay baseline upload tài liệu của ADR-0013/0045; cấu trúc cũ giữ để đọc lịch sử/migration.

## Xin nghỉ

Người dùng xác nhận trường mới là **Người duyệt**, không phải tạo đơn thay. Staff tự chọn Leader của Team hiện tại; người có capability review Team hoặc đang được gán lãnh đạo Team gửi CEO. Capability mới `review_leader_leave_request` cấp cho group CEO trong cấu hình MRE; runtime không dựa vào tên người/Team/group. Chỉ actor đang hoạt động, có quyền xem và duyệt tương ứng mới được chọn; không tự duyệt.

API trả danh sách người duyệt tối thiểu UUID/mã/tên và loại tuyến. UI mặc định người đầu tiên theo mã; nếu nhiều người hợp lệ thì chọn trong danh sách. Không có người hợp lệ thì báo rõ và chặn gửi; không tự cấp quyền hoặc chuyển sang HR. Quy trình của CEO tự xin nghỉ chưa được xác nhận, không tự duyệt hoặc suy ra người thay thế.

Đơn mới giữ `assigned_approver` (Employee nullable để tương thích đơn cũ). Tạo/sửa kiểm lại người được chọn theo quyền và Team hiện tại, chỉ thông báo cho người được chọn. Duyệt kiểm người được giao cùng capability/scope hiện tại trong transaction; cùng một cấp, cấm self-review và xử lý hai lần. Đơn cũ chưa gán người dùng phạm vi hiện tại; Leader xin nghỉ được CEO xem/duyệt, không sửa trạng thái hoặc lịch sử cũ. Khi requester chuyển Team, Leader cũ không được xem/duyệt; requester có thể sửa đơn pending để chọn lại tuyến mới. Chỉ trả field tối thiểu, không hồ sơ HR/credential.

Không đổi công đã nhập, công thức công, payroll, account hoặc quyền HR duyệt thay.
