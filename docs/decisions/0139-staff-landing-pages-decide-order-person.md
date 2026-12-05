# ADR-0139: Nhân sự khai page LadiPage/Webcake của mình; đơn không có mã Ads thì tính theo người giữ page

- Status: `Accepted`
- Date: `2026-12-04`
- Deciders: Người dùng, 04/12/2026. Sau khi xem mockup, người dùng chốt:
  - page là landing LadiPage và Webcake;
  - "Nhân sự + Leader" được thêm/sửa/xóa;
  - page "Quyết người của đơn";
  - "Mã Ads trước, page sau";
  - "Mỗi page một người";
  - "Chỉ đơn mới".
- Chỗ đặt màn:
  - người dùng bác đặt ở Báo cáo chi phí ("báo cáo chi phí chỉ để view thôi");
  - người dùng bác sửa danh sách page của Cấu hình kết nối ("không khác gì phá đi cấu hình kết nối hiện tại, cái chúng ta cần là extend khả năng");
  - người dùng bác thêm mục vào Cấu hình chi phí ("ý tưởng thật sự quá tệ") và chỉ hướng: từ dòng nhân sự có sẵn ở Cấu hình kết nối → Doanh số ("Đỗ Hoàng Việt 38 page"), làm một màn khác, không xóa màn hiện tại. Người dùng duyệt mockup "Page theo nhân sự": "đúng rồi đấy". Mockup phải giữ đủ menu và đúng giao diện hiện tại.
- Related source of truth: [CRM contract](../architecture/crm-contract.md), [ADR-0128](0128-erp-only-ads-identity.md), [ADR-0130](0130-pos-marketer-as-ads-code.md), [ADR-0133](0133-pos-campaign-as-ads-code.md), [ADR-0138](0138-pos-webcake-orders-for-teams-without-webhook.md)
- Related open decision: `Không có`
- Supersedes: `Không có`
- Superseded by: `Không có`
- Status rationale: Người dùng duyệt ngày 04/12/2026. Chưa hiện thực.
- Mockup: `apps/mrerp/frontend/mockups/page-theo-nhan-su/` (dùng component và CSS thật của CRM).

## Context

- Có những đơn không mang mã Ads nào: ô Ads trên form trống, link không có campaign của Team, POS không ghi marketer và link không có biệt danh. Các đơn này đang nằm ở dòng "Chưa nhận diện" của Team (ADR-0128).
- Người chạy quảng cáo biết rõ landing page nào là của mình. Họ được yêu cầu có một màn hình để xem, thêm, sửa và xóa danh sách page đó.

## Decision

- **Màn hình:** một màn mới "Page theo nhân sự" trong Cấu hình kết nối → Team → Doanh số. Màn hiện tại (danh sách Webcake theo API → nhân sự → page) giữ nguyên.
  - Cách vào: mỗi dòng tên nhân sự ở màn hiện tại (ví dụ "Đỗ Hoàng Việt · 38 page") có thêm link "Xem page →". Màn mới có nút "← Về danh sách theo API".
  - Bên trái là danh sách nhân sự kèm số page; bên phải là page của người đang chọn, gồm cả Webcake và LadiPage.
  - Mỗi page có số đơn và doanh số tháng (90%, ADR-0075) và trạng thái.
  - Page lấy từ đúng dữ liệu màn hiện tại (page có đơn theo mã Ads của ai thì thuộc người đó), cộng thêm page nhân sự tự thêm ("Thêm tay").
  - Có "+ Thêm page", Sửa, Xóa (hộp xác nhận trong app), ô tìm, lọc theo loại và nguồn, chia trang.
  - Xóa được cả page "Tự nhận từ đơn" lẫn page "Thêm tay" (người dùng chốt "Xóa được cả hai"):
    - xóa chỉ bỏ page khỏi danh sách của người đó;
    - đơn và doanh số đã tính giữ nguyên;
    - page đã xóa không tự hiện lại dưới người đó khi có đơn mới, trừ khi thêm lại.
  - Nhân sự chỉ thấy mình; Leader/CEO thấy cả Team.
  - Không đổi Báo cáo chi phí, Quảng cáo và các phần khác của Cấu hình kết nối.
- **Quyền** (kiểm ở server):
  - nhân sự xem, thêm, sửa và xóa page của chính mình;
  - Leader/CEO làm được việc đó cho mọi người trong Team mình, kể cả chuyển page sang người khác.
- **Danh sách và người giữ là hai chuyện riêng** (người dùng chốt "Dưới tất cả họ"):
  - page hiện dưới mọi người có đơn trên page đó, giống màn hiện tại;
  - người giữ page chỉ là người đã thêm page bằng tay (hoặc được Leader/CEO chuyển cho). Page tự nhận từ đơn không có người giữ.
- **Mỗi page một người giữ.** Page được nhận diện bằng link, gồm tên miền và đường dẫn; bỏ `www`, query và dấu `/` cuối. Thêm một page mà người khác trong Team đang giữ thì bị từ chối, kèm tên người đang giữ.
- **Thứ tự quyết người của đơn** (cả đơn POS lẫn đơn webhook Webcake):
  1. mã Ads trên form;
  2. campaign của Team (ADR-0133);
  3. tên marketer trên POS (ADR-0130);
  4. biệt danh trên link (ADR-0127);
  5. **người giữ page.** Bước này chỉ dùng khi đơn không có mã Ads nào.
- Người giữ page phải đang làm việc trong Team theo ERP. Nếu người đó đã nghỉ thì đơn rơi về "Chưa nhận diện".
- **Chỉ áp cho đơn mới:** đơn đến sau khi page được thêm. Đơn đã tính không đổi người. Sửa hoặc xóa page cũng không đổi đơn cũ.
- Mọi lần thêm, sửa, xóa hay chuyển page đều ghi Audit, gồm người làm, giá trị trước và giá trị sau.

## Consequences

- Dòng "Chưa nhận diện" giảm dần khi nhân sự khai page.
- Mã Ads vẫn thắng page. Một page nhiều người chạy chung vẫn chia đơn theo mã như trước.
- Có thêm một bảng page theo Team và người giữ, cần migration.
- Rollback: tắt bước 5. Đơn đã tính theo page có Audit ghi lý do `page_owner` để tìm và chuyển lại bằng tay nếu cần.
