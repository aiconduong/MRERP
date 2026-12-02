# ADR-0116: Ô Tìm ở Cấu hình kết nối (Team đang mở)

- Status: `Accepted`
- Date: `2026-11-28`
- Deciders: Người dùng, 28/11/2026:
  - "ở cấu hình kết nối cho cả doanh số và cpqc một nút tìm kiếm, tìm kiếm dựa trên tài khoản quảng cáo, id, page, tên nhân sự";
  - chọn "Chỉ Team đang mở";
  - "Làm thật".
- Related source of truth: [ADR-0113](0113-leader-adds-ad-accounts.md), [ADR-0109](0109-ladipage-form-orders.md)
- Supersedes: `Không có`
- Superseded by: `Không có`

## Decision

- Thêm **một ô Tìm** ở hàng tiêu đề của Team, cạnh các tab Doanh số / CPQC / Cấu hình chung. Phần còn lại của giao diện giữ nguyên.
- Ô Tìm **chỉ tìm trong Team đang mở**, trên ba loại:
  - **Tài khoản quảng cáo:** Facebook (tên, ID có hoặc không có `act_`, một phần ID) và Google (tên, ID khách hàng, có gạch ngang hay không đều được).
  - **Page:** Webcake và LadiPage, theo tên, tên miền, đường dẫn, mã page, hoặc tên nhân sự có đơn trên page.
  - **Nhân sự:** mã ERP, họ tên, mã Ads. Mỗi kết quả kèm các page có đơn của người đó.
- Gõ không dấu vẫn tìm được, ví dụ "huu" ra "Hữu". Cần ít nhất 2 ký tự; mỗi lần trả tối đa 30 kết quả.
- Kết quả xếp theo nhóm. Mỗi dòng ghi nơi nó nằm, ví dụ "CPQC · Facebook". Bấm vào một dòng (hoặc chọn bằng ↑ ↓ rồi Enter):
  - màn hình chuyển sang đúng tab và nguồn;
  - riêng page Webcake, danh sách được lọc theo page đó;
  - dòng tương ứng được tô sáng.
- API `GET /api/v1/crm/connections/search/?team=&q=` (`connection_search.py`):
  - chỉ đọc bảng của CRM, không gọi Meta hay Google, không trả token;
  - dùng đúng quyền xem của các màn hiện có: Ads chỉ thấy tài khoản Facebook đã có campaign của mình và page có đơn của mình;
  - Kế toán, BackOffice và Team ngoài phạm vi bị chặn.

## Consequences

- Không thêm bảng, không có migration.
- Mỗi lần tìm đọc danh sách page của Team qua `page_rows`. Ô Tìm chờ 200 ms sau khi ngừng gõ mới gửi, để không gọi quá nhiều.

## Kiểm chứng

- `crm_domain/test_connection_search.py`:
  - tìm tài khoản theo tên, một phần ID, `act_`, ID Google có gạch ngang;
  - page và nhân sự không dấu;
  - page của Team khác không bao giờ hiện;
  - từ khóa quá ngắn;
  - Team khác và Kế toán bị chặn;
  - Ads không thấy tài khoản chưa có campaign của mình.
- `apps/mrerp/frontend/e2e/connection-search.spec.ts`:
  - kết quả tài khoản mở CPQC · Facebook và tô sáng dòng;
  - kết quả page mở Doanh số · Webcake và lọc đúng page;
  - không tìm thấy;
  - màn 375px không tràn.
