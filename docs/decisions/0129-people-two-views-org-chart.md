# ADR-0129: Nhân sự còn hai chế độ xem, Team gộp vào Sơ đồ tổ chức, bỏ Nhật ký

- Status: `Accepted`
- Date: `2026-12-03`
- Deciders: Người dùng, 03/12/2026: "thu gọn lại chỉ còn sơ đồ tổ chức -> xóa "Team", nhưng ở "Team" thì bấm được vào từng nhân sự để xem và sửa được thông tin thì áp dụng cho sơ đồ tổ chức, trường hợp staff vào xem thì chỉ hiện mỗi team mình"; "xóa "nhật ký""; "dùng impeccable và taste design thiết kế lại … thay toàn bộ layout, theme, style, boxes". Trả lời câu hỏi cùng ngày: "Giữ Danh bạ"; "Chỉ module Nhân sự". Chọn mẫu giao diện trong 3 phương án: "Chọn C" (cây tổ chức).
- Related source of truth: [Ma trận quyền People](../architecture/people-authorization-matrix.md), [Nghiệm thu vòng đời account](../testing/people-account-lifecycle-acceptance.md), [ADR-0123](0123-report-new-view-and-clean-theme.md) (bảng màu "Sáng")
- Related open decision: `Không có`
- Supersedes: Tab "Team" và tab "Nhật ký" của màn Nhân sự.
- Superseded by: `Không có`
- Status rationale: Người dùng yêu cầu trực tiếp và chọn phạm vi ngày 03/12/2026.

## Context

Màn Nhân sự có bốn tab: Danh bạ, Sơ đồ tổ chức, Team và Nhật ký.

- Sơ đồ tổ chức chỉ để xem, không bấm được vào người.
- Tab Team lặp lại cùng dữ liệu, nhưng mới là nơi mở hồ sơ và quản lý Team, Leader.
- Nhật ký là danh sách audit People thô.

## Decision

1. **Hai chế độ xem.** Màn Nhân sự chỉ còn **Danh bạ** và **Sơ đồ tổ chức**.
   - Đầu màn: số hồ sơ / chính thức / thử việc (bấm để lọc Danh bạ) và số Team; ô Tìm, lọc Team, nút "Thêm Team" và "Thêm nhân sự".
   - Danh bạ chia nhóm theo Team, đầu nhóm ghi số người và Leader; giữ duyệt chính thức và nhập/xuất CSV.
   - Tìm và lọc chạy trên dữ liệu server đã trả về cho tài khoản đó (tải hết một lần), không còn phân trang.
2. **Sơ đồ tổ chức là cây CEO → Team → nhân sự, nhận việc của tab Team.**
   - Mỗi người trong cây bấm được để mở hồ sơ. Hồ sơ mở thành hộp giữa màn (toàn màn trên điện thoại). Xem và sửa theo đúng quyền server trả về, như trước.
   - Ai có cả `manage_organization` và `manage_membership` thì thêm Team (nút ở đầu màn), đổi mã/tên, lưu trữ Team trống, gán và gỡ Leader bằng nút bánh răng ở từng Team.
   - Người chưa vào Team hiện thành một nhóm riêng cho người quản lý được.
3. **Staff chỉ thấy Team mình.** Giữ phạm vi server như cũ:
   - `visible_employee_queryset`: Staff thấy người cùng Team.
   - `TeamViewSet`: Staff chỉ thấy Team của mình.
   - Leader thấy danh sách Team nhưng chỉ thấy người của Team mình lãnh đạo. Sơ đồ ẩn các Team không có ai trong phạm vi.
   - Lọc trên giao diện chỉ để hiển thị, không phải hàng rào quyền.
4. **Bỏ tab Nhật ký.**
   - Audit vẫn được ghi như cũ; endpoint `/api/v1/people/audit/` và capability `view_people_audit` giữ nguyên.
   - CEO vẫn đọc audit ở Admin Panel. HR không còn màn xem audit People.
5. **Giao diện.**
   - Chỉ module Nhân sự: màn chính, hộp hồ sơ, hộp Thêm nhân sự. Dùng token bảng màu "Sáng" của ADR-0123.
   - CSS riêng `src/people/people.css`, gói dưới lớp `.pp`, nên các quy tắc People cũ trong `App.css`/`clean.css` không còn áp vào màn này. Module khác giữ nguyên.

## Alternatives considered

- Bỏ cả Danh bạ, chỉ còn Sơ đồ tổ chức: người dùng chọn giữ Danh bạ.
- Đổi giao diện toàn ERP: người dùng chọn chỉ module Nhân sự.
- Mẫu A (bảng + hồ sơ trượt bên phải) và mẫu B (cột Team dạng bảng): người dùng chọn mẫu C.

## Consequences

- Không đổi backend, migration hay quyền.
- HR muốn xem audit People thì cần CEO, hoặc một yêu cầu mới mở lại màn audit.
- Màn hình tải toàn bộ nhân sự trong phạm vi một lần; với quy mô MRE hiện tại (vài chục đến vài trăm người) là chấp nhận được.
- Test: e2e `people-org-chart.spec.ts` (CEO 1280/375 px: Danh bạ theo Team, lọc trạng thái, cây, quản lý Team, mở/đóng hồ sơ, không tràn ngang; Staff chỉ một Team, không có nút quản lý). `people-foundation.spec.ts` giữ nguyên nhãn và luồng tạo, sửa, gán Team.
