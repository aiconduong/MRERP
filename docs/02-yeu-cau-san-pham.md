# 02 — Yêu cầu sản phẩm

Đây là các luật nghiệp vụ chung. Yêu cầu chi tiết từng phần tra ở [docs/README.md](README.md).

## Mô hình người dùng

**Đã chốt.** Không gộp mọi thuộc tính vào một cột `role`. Tách: cấp bậc, employment status (thử việc là trạng thái, không phải cấp bậc), Team và quan hệ quản lý (`CEO → Team → Employee`, không có tầng Phòng ban), chức năng nghề, capability, phạm vi dữ liệu (bản thân, Team, được giao, toàn công ty).

Mọi endpoint nhạy cảm kiểm ở máy chủ: account/employment, product, action, phạm vi, object và field. Không tin `role`, `team_id`, `owner_id` hay capability do client gửi.

## Nhân sự và tài khoản

**Đã chốt** (ADR-0010 và phần People).

- Thêm nhân sự: bắt buộc mã nhân sự (tự do, không trùng, không phân biệt hoa thường); HR chọn có tạo tài khoản hay không. Có tạo thì account và Employee được tạo trong một thao tác; server trả mật khẩu tạm đúng một lần.
- HR chỉ thêm với trạng thái `Thử việc`; Leader quyết định chuyển sang `Chính thức`.
- HR/CEO quản lý account và employment toàn công ty; Leader reset mật khẩu trong Team mình; Staff tự sửa các trường được phép trong `Hồ sơ của tôi`.
- `Tạm nghỉ` khóa account, giữ bundle quyền; `Nghỉ việc` khóa account và thu hồi bundle; `Kích hoạt lại` khôi phục.
- Admin access bundle chỉ dành cho CEO.
- Mật khẩu không lưu trong Employee, audit hay log.

## Task

**Đã chốt.** MRERP sở hữu Task: UUID, người giao, người nhận, trạng thái, hạn, liên kết đối tượng. MREKANBAN không tạo nguồn Task thứ hai. Màn đang dùng là "Quản lý Task" (ADR-0145, ADR-0152); quyền của backend Task cũ ở [ma trận Task](architecture/task-authorization-matrix.md).

## Dashboard

**Đã chốt.** Dashboard đọc snapshot cục bộ. Product nguồn lỗi thì vẫn tải, hiện dữ liệu gần nhất kèm thời điểm và cảnh báo cũ; HR, Task, nghỉ phép không bị treo. **Chưa quyết định:** ngưỡng cũ, timeout, retry, SLA.

## CRM

**Đã chốt.** Kế toán nhận giá, phí, thanh toán, đối soát; Marketing nhận thông tin khách và dữ liệu chiến dịch cần thiết; dùng chung một bảng không có nghĩa nhận cùng payload. **Chưa quyết định:** ma trận field-level cụ thể.

## Sao và thưởng

**Đã chốt** (ADR-0013, ADR-0020). CRM chỉ phát sự kiện thành tích, không tự cộng sao. Ledger chỉ thêm, sao không hết hạn; bảng xếp hạng không lộ giao dịch người khác.

## MKTLogin

**Đã chốt** (ADR-0014, ADR-0015). Đích: tài nguyên trong ASSETCONTROL liên kết được với đối tượng thật trong MKTLogin bằng định danh ổn định và kiểm chứng được; một URL hay tên giống nhau không đủ. Mỗi Team có workspace riêng. **Chưa quyết định** (OD-27, OD-28): tài nguyên nào, ai được link/unlink, thao tác qua API, dữ liệu sao chép, xử lý lỗi, thu hồi khi nghỉ việc.

## Chưa được tự chọn

Công thức lương; chấm công và phép ngoài baseline; luồng phê duyệt ngoài [yêu cầu chính thức](product/approval-requirements.md); đổi thưởng ngoài ADR-0020; field matrix CRM; danh sách cấp bậc và capability chính thức. Đầy đủ ở [open-decisions](decisions/open-decisions.md).

Tiếp theo: [03 — Thiết kế kỹ thuật](03-thiet-ke-ky-thuat.md).
