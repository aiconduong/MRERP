# ADR-0148: Người giữ page quyết cả đơn mang mã không ai giữ; làm phần nền trước, áp cả tháng 12

- Status: `Accepted`
- Date: `2026-12-09`
- Deciders: Người dùng, 09/12/2026. Bối cảnh: nhận diện nhân sự Team Thái lệch Sheet. Người dùng chọn "Gắn mã + page", rồi chọn:
  - người: HUNGTHAID là "Đào Minh Hưng MRE015"; các mã nhỏ gắn theo trùng tên với người mới vào ("Đúng, gắn hết");
  - phạm vi: "Cả tháng 12";
  - quy mô: "Phần nền trước" (chưa làm màn hình);
  - mã rác: "Người giữ page".
- Related source of truth: [CRM contract](../architecture/crm-contract.md), [ADR-0139](0139-staff-landing-pages-decide-order-person.md), [ADR-0122](0122-manual-report-tabs-and-code-orders.md), [ADR-0128](0128-erp-only-ads-identity.md)
- Related open decision: `Không có`
- Supersedes: hai điểm của ADR-0139: "Chỉ đơn mới" và "page chỉ dùng khi đơn không có mã".
- Superseded by: `Không có`
- Status rationale: Người dùng chọn trực tiếp trong task. Phần màn hình của ADR-0139 vẫn chưa làm.

## Context

- Từ 07 đến 09/12, Sheet ghi khoảng 430 đơn cho HUNGTHAID. Trên CRM, các đơn này bị chia ra hơn 20 mã như 187, BỘT, TIN, DIỆT, SALAD.
- Nguyên nhân: form của các trang `homepana.top` và `homemelo.top` để ô "mã Ads" ghi tên sản phẩm hoặc con số, không ghi mã người.
- Khớp số điện thoại với Sheet cho thấy khoảng 390 trong 463 đơn mang mã rác là của HUNGTHAID.
- Campaign Facebook của các đơn này nằm trong các tài khoản quảng cáo Thái mà CRM chưa đọc được, nên CRM cũng không nhận ra người qua campaign.

## Decision

- **Bảng người giữ page** (`crm_domain_pageowner`): mỗi page của một Team có một người giữ.
  - Page nhận diện bằng link: tên miền và đường dẫn, bỏ `www`, query và dấu `/` cuối.
  - Có thể gắn cả một tên miền, ví dụ `homepana.top`. Page cụ thể thắng tên miền.
- **Luật tính đơn.** Một đơn không có mã Ads, hoặc mang mã mà không ai trong Team giữ trên ERP (và không phải mã của ai trong công ty), thì tính cho người giữ page của đơn.
  - Người giữ phải đang làm việc trong Team theo ERP.
  - Mã Ads mà có người giữ vẫn thắng page.
  - Người duyệt đã chọn người cho đơn thì giữ lựa chọn đó.
- **Chưa có màn hình.** Người giữ page được gắn bằng lệnh `set_page_owner`, có Audit (`page_owner.set` / `page_owner.removed`). Màn "Page theo nhân sự" của ADR-0139 làm sau.
- **Áp cả tháng 12.** Lệnh `apply_page_owners` (chạy thử mặc định, `--commit` mới ghi) chỉ cho tháng hiện tại:
  - đơn đã tính dưới mã không ai giữ, trên page có người giữ: chuyển sang người giữ, giữ nguyên tiền và ngày, có Audit `page_owner.moved`;
  - đơn bị loại vì "form thiếu mã Ads" trên page có người giữ: đưa lại hàng chờ để luật thường quyết lại, có Audit `page_owner.requeued`.
- **Gắn ban đầu** (người dùng chốt): `homepana.top` và `homemelo.top` cho Đào Minh Hưng (MRE015). Các mã ERP được gắn:
  - HUNGTHAID → MRE015;
  - THANHPV → MRE090;
  - GIANG → MRE079;
  - QHA → MRE098;
  - LSON → MRE097;
  - TMDAT → MRE086;
  - NTVINH → MRE099.

## Consequences

- Dòng "Chưa nhận diện" của Thái giảm mạnh. Đơn trên trang của Hưng về Hưng kể cả khi form ghi sai mã.
- Một tên miền nhiều người chạy chung thì không gắn cả tên miền, chỉ gắn từng page.
- Rollback:
  - xóa người giữ page bằng `set_page_owner` với employee rỗng;
  - đơn đã chuyển có Audit `page_owner.moved` để tìm và chuyển lại.
