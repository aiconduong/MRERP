# ADR-0149: Đọc chi phí Shopee Ads và đơn Shopee qua app riêng của công ty, theo shop của từng nhân sự

- Status: `Accepted`
- Date: `2026-12-10`
- Deciders: Người dùng, 10/12/2026. Bối cảnh: Leader Team Sàn và EDU chạy Shopee Ads trên shop Philippines; muốn CRM gọi thẳng API Shopee như Facebook/Google, không qua bên thứ ba. Người dùng đã chọn:
  - "mở lại Team Sàn, doanh số lấy qua app này luôn";
  - "team nào cấu hình shopee thì team đấy nhận nguồn dữ liệu";
  - nhận diện người theo **shop** ("Cách A"): mỗi shop gắn cho một nhân sự có mã Ads, ví dụ Phan Anh Thái (EDU);
  - "chỉ bật phần Shopee" (CRM vẫn dừng các worker khác từ 09/12);
  - bộ đọc riêng như Google; Leader của Team và CEO cấu hình; doanh số theo ngày đặt, giá trị đơn, loại đơn huỷ; đọc từ 01/12/2026.
  - Leader xác nhận CPQC Shopee là "Chi phí Dịch vụ Hiển thị"; mỗi shop là của một nhân sự; Leader giữ tài khoản chính vào được mọi shop.
- Related source of truth: [CRM contract](../architecture/crm-contract.md), [khảo sát API quảng cáo](../architecture/ads-platforms-api-research.md), [ADR-0091](0091-google-ads-reader-per-team-mcc.md), [ADR-0096](0096-google-ads-cost-sync.md), [ADR-0128](0128-erp-only-ads-identity.md)
- Related open decision: [OD-29](open-decisions.md). ADR này giải quyết phần Shopee của OD-29. TikTok vẫn Chưa quyết định.
- Supersedes: phần "Sàn ẩn khỏi CRM" của [ADR-0092](0092-ads-units-in-team.md); ô "Sắp có" Shopee của [ADR-0090](0090-connection-settings-redesign.md).
- Superseded by: `Không có`
- Status rationale: Người dùng chọn trực tiếp từng điểm trong task.

## Context

- Công ty có app trên Shopee Open Platform loại "Hệ thống nội bộ của người bán" (Seller In House System), tên `baocaoads`, đang chờ Go-Live (10/12/2026). App cũ "MRE Shopee PH Telegram Report" thuộc một script khác và không dùng cho CRM: refresh token Shopee dùng một lần, hai hệ thống chung một app sẽ làm chết chìa của nhau.
- Shopee không có quyền chỉ đọc ở mức khoá. Access token sống 4 giờ; refresh token dùng một lần, sống 30 ngày; uỷ quyền shop có hạn.
- Đơn Shopee không đi qua link Webcake, không có mã Ads. Chi phí Shopee Ads tính theo shop.

## Decision

1. **Bộ đọc riêng** `shopee-reader`, cùng khuôn bộ đọc Google (ADR-0091):
   - mTLS trên mạng nội bộ; CRM không cầm `partner_key`, access token hay refresh token;
   - `partner_key` do trình duyệt mã hoá trước khi gửi (cùng cơ chế token Facebook/JSON Google); bộ đọc tự giữ và tự làm mới token trong thư mục bí mật của nó;
   - **chỉ đọc**: bộ đọc chỉ có danh sách đường dẫn Shopee cố định để đọc (thông tin shop, chi phí Ads theo ngày, danh sách và chi tiết đơn, đổi/làm mới token). Không có đường nào sửa shop, giá, đơn hay quảng cáo.
2. **Mỗi Team một nguồn Shopee**: `partner_id` + `partner_key` của app. Leader của Team đó và CEO nhập, đổi, gỡ ở **Cấu hình kết nối → Team → CPQC → Shopee Ads**; có Audit.
3. **Uỷ quyền**: CRM tạo link uỷ quyền Shopee với địa chỉ quay về trên `https://mrecom.vn`. Leader đăng nhập **tài khoản chính**, chọn các shop. Shop nào được uỷ quyền thì hiện trong danh sách shop của Team. Hết hạn uỷ quyền thì CRM báo để Leader bấm lại.
4. **Shop → nhân sự** (Cách A): Leader/CEO gắn mỗi shop cho một nhân sự đang làm việc trong Team theo ERP. Mã Ads của người đó lấy từ ERP (ADR-0128). Shop chưa gắn người vào dòng "Chưa nhận diện" của Team. Đổi người giữ shop chỉ áp từ ngày đổi; số cũ giữ người cũ.
5. **Chi phí**: "Chi phí Dịch vụ Hiển thị" theo ngày của từng shop (`expense` của báo cáo CPC Ads cấp shop), đổi sang VND bằng tỷ giá tháng của Team như các nguồn khác.
6. **Doanh số**: đơn Shopee của shop, tính theo **ngày đặt**, giá trị = **tổng tiền đơn khách trả**; đơn huỷ bị loại; đơn đổi trạng thái được cập nhật ở lần đọc sau. Không đọc thông tin cá nhân người mua (app tắt quyền PII).
7. **Báo cáo**: Team Sàn mở lại trong CRM. Shopee là một khối mới cạnh GG/FB trong Team: người có vị trí "Ads Shopee" vào khối Shopee. CPQC Shopee = chi phí Shopee ÷ đơn Shopee của cùng người, cùng ngày.
8. **Đọc theo lịch**, từ **01/12/2026**: worker Shopee chạy riêng; các worker khác vẫn dừng theo yêu cầu 09/12. Bật worker này không bật lại đường nhận webhook hay đọc POS/Facebook/Google.

## Consequences

- Phải chờ Shopee duyệt Go-Live mới có `partner_id`/`partner_key` Live. Trong lúc chờ, bộ đọc thử bằng bản Test.
- Mất token (Shopee huỷ uỷ quyền, quá 30 ngày không làm mới) thì Team thấy cảnh báo và Leader uỷ quyền lại; số đã đọc giữ nguyên.
- `partner_key` có hạn (app cũ hết hạn 06/01/2027). Đổi khoá ở Cấu hình kết nối, uỷ quyền shop không mất.
- Các con số API (tên trường, giới hạn ngày, phân trang) kiểm lại bằng app thật trước khi tính vào báo cáo.
