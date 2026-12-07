# ADR-0143: Node.js chạy với dữ liệu bắt đầu lại

- Status: `Accepted`
- Date: `2026-12-07`
- Deciders: Người dùng, 07/12/2026.
  - "Chỉ cần viết lại toàn bộ app sang Node, sau đó data, dữ liệu thiết lập lại từ đầu cũng được."
  - Chọn: nguồn code là bản đang chạy prod; giữ danh sách nhân sự, Team và cấu hình CRM; giữ cấu trúc bảng như cũ.
- Related source of truth: [Thiết kế kỹ thuật](../03-thiet-ke-ky-thuat.md)
- Related open decision: `Không có`
- Supersedes: một phần [ADR-0140](0140-backend-nodejs.md) (lên prod từng đợt trên CSDL đang chạy, so API với Django trước mỗi đợt).
- Superseded by: `Không có`
- Status rationale: Người dùng duyệt ngày 07/12/2026.

## Context

- ADR-0140 chuyển sang Node trên đúng CSDL đang chạy, so từng API với Django rồi lên prod từng đợt. Cách này mất thêm khoảng 1 tuần cho phần so và chuyển đợt.
- Người dùng chấp nhận bắt đầu lại dữ liệu để rút gọn việc chuyển.

## Decision

- **Nguồn code:** bản đang chạy trên prod (như ADR-0140). Tính năng chưa deploy làm sau.
- **Cấu trúc bảng:** giữ như hiện tại (schema prod). Node không đổi bảng.
- **Dữ liệu chép sang từ CSDL cũ:**
  - ERP: nhân sự, Team, Leader, mã Ads. Tài khoản chép sang.
    - **Cập nhật 07/12/2026:** người dùng chốt giữ mật khẩu cũ (`PASSWORD_MODE=keep`), thay cho "mọi người đặt mật khẩu mới". Node đọc được mã băm mật khẩu của Django.
  - ERP cài đặt (người dùng chốt 07/12/2026: "Có, chép sang"): ngày lễ, mã chấm công theo nhân sự, bảng chấm công Team, vị trí phê duyệt, loại mua và loại tài nguyên, ủy quyền CEO, quà, cài đặt thông báo cá nhân.
  - CRM: cấu hình (token, tài khoản QC, kết nối Webcake/POS, danh sách đen, gán sản phẩm, page theo nhân sự, mã Ads).
- **Dữ liệu CRM tháng 12/2026:** tải lại từ nguồn (Facebook và Google chỉ đọc, POS, Webcake, Sheet), rồi đối chiếu với Sheet.
- **Dữ liệu còn lại bắt đầu trống:** nghỉ phép, chấm công, Yêu cầu chính thức, Bảng tin, sao và đổi thưởng, tuyển dụng, tài liệu, task, Audit, số CRM trước tháng 12.
- **CSDL cũ:** sao lưu và giữ riêng trên VPS để tra cứu. Không xóa.
- **Chỗ đặt CSDL mới** (người dùng chọn 07/12/2026: "CSDL mới, cùng chỗ"): `mrerp_node` và `mrecrm_node` trong chính container Postgres ERP và CRM của prod. CSDL cũ `mrerp`, `mrecrm` giữ nguyên bên cạnh, nên quay lui chỉ là bật lại Django ([deploy/README](../../apps/node-backend/deploy/README.md)).
- **Lên prod một lần:** sao lưu, dừng Django, bật Node với CSDL mới, tải bù đơn và chi phí phát sinh trong lúc đổi. Rollback: bật lại Django với CSDL cũ (mất dữ liệu nhập trên Node từ lúc đổi). Cần người dùng duyệt "Đưa lên VPS".
- Không đòi Node đọc phiên đăng nhập Django; mọi người đăng nhập lại.
- Giữ nguyên các điều khác của ADR-0140: stack, giữ API cho frontend, tạm dừng tính năng mới, Facebook/BM chỉ đọc.

## Consequences

- Bỏ được bước so API với Django trên dev và lên prod nhiều đợt.
- Thêm việc: script chép nhân sự và cấu hình CRM; tải lại tháng 12 và đối chiếu với Sheet.
- Số CRM ngày 1–7/12 có thể khác số đã hiển thị, vì tải lại lấy trạng thái đơn mới nhất.
- Leader không còn xem được tháng 10–11 trên app; muốn xem phải tra CSDL cũ.
- Lịch sử nghỉ phép, Yêu cầu chính thức, sao thưởng, Audit cũ không còn trên app.
