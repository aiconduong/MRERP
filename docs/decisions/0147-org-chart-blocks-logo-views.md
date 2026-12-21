# ADR-0147: Sơ đồ tổ chức theo khối, logo Team và nhiều kiểu xem

- Status: `Accepted`
- Date: `2026-12-09`
- Deciders: Người dùng, 09/12/2026. Yêu cầu: Leader thêm logo Team ở bánh răng; chỉ hiện nhân sự đang hoạt động; Philippines có 3 khối EDU, Sàn, Trend (Trend Ads + Trend Test là 1 Team nhưng 2 khối); Thái Lan và Malaysia chia Google/Facebook; EDU chia EDU Ads/EDU Test; học Lark (nhiều kiểu xem trên cùng một sơ đồ), bớt đường nối. Người dùng đã chọn: người Test ở Thái/Malaysia "option 2+3 là đúng" (mỗi người thuộc Google hoặc Facebook); thêm ô "Nhóm" ở bánh răng; ẩn cả Tạm nghỉ; đủ 4 kiểu xem.
- Related source of truth: [02 — Yêu cầu sản phẩm](../02-yeu-cau-san-pham.md), [03 — Thiết kế kỹ thuật](../03-thiet-ke-ky-thuat.md)
- Related open decision: `Không có`
- Supersedes: cây Thị trường → Team → Bộ phận của ADR-0142.
- Superseded by: `Không có`
- Status rationale: Người dùng yêu cầu và chọn phương án trực tiếp. Chỉ là cách hiển thị và cài đặt hiển thị; không đổi quyền xem nhân sự, không đổi cơ cấu `CEO → Team → Employee`.

## Decision

1. **Chỉ người đang làm việc** (Chính thức, Thử việc) hiện trên sơ đồ. Tạm nghỉ và Nghỉ việc bị ẩn. Danh bạ giữ nguyên.
2. **Cấp hiển thị:** Thị trường → Nhóm → khối → người.
   - **Nhóm**: ô "Nhóm trên sơ đồ" của Team (HR/CEO sửa). Các Team cùng Nhóm hiện chung một nhánh và mỗi Team là một khối. Ví dụ Trend Ads và Trend Test cùng đặt Nhóm "Trend". Để trống thì Nhóm là tên Team.
   - **Chia khối** của Team (HR/CEO chọn): Không chia, Ads/Test, hoặc Google/Facebook.
     - Ads/Test: vị trí "Test" vào khối Test, còn lại vào Ads.
     - Google/Facebook: "Ads Google" vào Google, mọi người khác (kể cả Test) vào Facebook. Chỉ có đúng 2 khối, không có khối thứ ba (người dùng 09/12/2026). HR/CEO hoặc Leader của Team chuyển từng người sang Google ở bánh răng.
     - Ở Sơ đồ dọc, các nhóm của một thị trường nằm ngang (Philippines: Sàn | EDU | Trend) và mỗi khối là một khung riêng (người dùng duyệt mockup 09/12/2026).
   - Thị trường của Team vẫn suy ra như ADR-0142: thị trường của số đông người trong Team, Team BACKOFFICE là Back Office.
   - Leader hiện ở đầu nhánh Team, không lặp trong danh sách người. Trưởng nhóm và Thử việc là nhãn nhỏ cạnh tên, không còn là tầng riêng.
3. **Logo Team:** HR/CEO hoặc Leader của chính Team đó tải lên hoặc gỡ ở bánh răng. Ảnh JPG, PNG hoặc WebP, tối đa 2 MB, kiểm nội dung như tệp Bảng tin. Mọi nhân sự đăng nhập đều xem được logo. Thay hoặc gỡ logo có ghi Audit.
4. **Bánh răng:** Leader của Team thấy bánh răng của Team mình, gồm logo và khối từng người. HR/CEO thấy thêm mã, tên, Nhóm, Chia khối, Leader và lưu trữ Team.
5. **4 kiểu xem trên cùng dữ liệu**, nhớ kiểu đã chọn trên máy. Thu gọn một nhánh thì nhánh đó gọn ở mọi kiểu.
   - Sơ đồ dọc: chỉ có đường nối từ CEO xuống thị trường.
   - Mindmap ngang: nhánh cong, mở/gọn từng nhánh.
   - Dàn ý: danh sách thụt lề, không có đường nối.
   - Lưới thẻ khối: mỗi khối một thẻ.
6. **Bảng tin:** ô người nhận có thêm mục "Cá nhân", liệt kê mọi người để chọn từng người mà không cần gõ tìm. Luật người nhận ở server giữ nguyên.

## Dữ liệu

File `apps/node-backend/schema/erp-org-chart.sql` chỉ thêm cột, có giá trị mặc định, và chạy một lần trên `mrerp_node`:
- Bảng `people_domain_team`: `group_name`, `block_split`, `logo_storage_key`, `logo_content_type`.
- Bảng `people_domain_employee`: `org_block`.

API mới:
- `PATCH /api/v1/people/teams/<uuid>/` nhận thêm `group_name` và `block_split`.
- `GET|POST|DELETE /api/v1/people/teams/<uuid>/logo/` cho logo Team.
- `PUT /api/v1/people/teams/<uuid>/blocks/` gửi `{employee_uuid, block}` để chọn khối cho một người.
