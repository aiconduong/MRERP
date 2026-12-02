# ADR-0122: Tab thêm tay ở Báo cáo và đơn ghi nhận dưới mã Ads

- Status: `Accepted`
- Date: `2026-12-02`
- Deciders: Người dùng, 02/12/2026. Bối cảnh: Malaysia không có tab xem từng người như EDU. Người dùng duyệt mockup `output/mockups/tab-nhan-su-them-tay.html` ("Làm thật") và chọn phạm vi "Tab + cộng đơn theo mã (Khuyên dùng)".
- Related source of truth: [CRM contract](../architecture/crm-contract.md), [ADR-0096](0096-google-ads-cost-sync.md) (bảng Mã Ads của Team), [ADR-0098](0098-webcake-auto-attribution-and-free-combo.md), [ADR-0102](0102-new-and-former-staff-in-reports.md), [ADR-0114](0114-webcake-orders-by-erp-profile.md), [ADR-0118](0118-ads-code-typo-fix.md), [ADR-0121](0121-ads-code-on-erp-profile.md)
- Related open decision: `Không có`
- Supersedes: Phần "đơn có mã Ads trên form chưa khớp ai thì giữ ở Cần kiểm tra" của ADR-0098/ADR-0114; phần "tra Facebook lỗi thì giữ đơn" đối với đơn có mã trên form.
- Superseded by: `Không có`
- Status rationale: Người dùng chọn phương án và duyệt kế hoạch ngày 02/12/2026.

## Context

- **Tab:** tab xem từng người ở Báo cáo chỉ tự sinh từ người có chức danh Ads trong ERP. Malaysia không có ai như vậy nên không có tab nào.
- **Đơn bị giữ:**
  - Đơn mang mã Ads chưa gắn hồ sơ (DAT, ML6, THANHNN…) bị giữ ở Cần kiểm tra (`radio_identity_unverified`), nên không vào doanh số Team.
  - Đơn có mã đã khớp người vẫn bị giữ khi tra Facebook lỗi (`ads_lookup_*`, `ads_identity_unverified`, `ads_account_outside_team`). Điều này trái ADR-0098 (mã trên form quyết định).
- **Số liệu prod 01/12:** Malaysia giữ 169 đơn; Trend giữ 280 đơn TAMVD vì Facebook và 103 đơn THANHNN.
- Nhân sự vào/ra nhanh. Gắn mã cho người phải chuyển đơn theo, không phải xử lý lại đơn.

## Decision

### Đơn có mã chưa gắn người vẫn vào doanh số Team

- **Người theo mã:** mã trên form không khớp ai của Team thì đơn được ghi cho "người theo mã":
  - `code_person(team, CODE) = uuid5(NAMESPACE_URL, 'mrecrm-adscode:{team}:{CODE}')`;
  - binding sổ báo cáo có `attribution_key = 'code:CODE'`;
  - màn Đơn ghi "Nhân sự mới · CODE".
- **Chỉ áp khi:**
  - mã hợp lệ (2–30 chữ, số hoặc `_`, không có `/`);
  - Team không có ai giữ mã;
  - không ai trong công ty giữ mã (người trong ngữ cảnh, hoặc bảng Mã Ads của bất kỳ Team nào).
- **Vẫn giữ ở Cần kiểm tra:** mã của Team khác, mã hai người cùng giữ, mã của người đã nghỉ trước ngày đơn, mã mâu thuẫn hoặc sai.
- **Không đổi:** luật trùng đơn, blacklist, giá và sản phẩm.

### Facebook không quyết định đơn có mã trên form

- Đơn có mã trên form không gọi Facebook nữa.
- Nếu đã có dữ liệu quảng cáo trong cache, đơn vẫn được gắn cờ lệch Ads như ADR-0098.
- Lỗi tra Facebook không còn giữ đơn có mã.

### Báo cáo đọc bảng mã lúc xem

- Doanh số của binding `code:CODE` được cộng cho người đang giữ mã trong bảng Mã Ads (gồm mã gõ nhầm, ADR-0118).
- Mã chưa ai giữ thì cộng vào dòng "Nhân sự mới · CODE" của Team. Dòng này có cả khi mã chỉ có đơn mà chưa có chi phí.
- **Khi Leader/CEO gắn mã cho người** (bảng Mã Ads của CRM hoặc ô Mã Ads ERP, ADR-0121):
  - đơn ở màn Đơn đổi sang tên người đó;
  - đơn còn giữ có mã đó được thử lại ngay.

  Báo cáo không phải sửa dữ liệu.

### Tab thêm tay

- **Bảng `ReportTab`:** `team_uuid`, `kind` (`code` | `employee`), `value`, `created_by`, `created_at`. Mỗi Team không trùng `(kind, value)`.
- **Tab theo mã:** mở dòng của người đang giữ mã, hoặc dòng "Nhân sự mới · CODE" khi mã chưa ai giữ.
- **Tab theo người:** người ERP của Team, mọi chức danh. Người rời Team thì tab ẩn đi.
- **Quyền:**
  - Ai đọc được Team thì thấy tab.
  - Chỉ CEO và Leader của Team được thêm hoặc bỏ tab.
  - Mỗi lần thêm/bỏ có Audit `report_tab_added` / `report_tab_removed`.
- **Ô chọn "+ Thêm tab"** gợi ý:
  - mã Ads có đơn trong 31 ngày (số đơn, doanh số, giờ đơn mới nhất);
  - nhân sự ERP của Team;
  - mã giống tên sản phẩm, để riêng nhóm "Không giống mã người".

  Enter để thêm; ô chọn vẫn mở để thêm tiếp. Gõ mã mới cũng thêm được.
- **Trong tab mã chưa gắn người:** có dòng nhắc kèm nút gắn người cho mã (dùng lại ô gắn mã đang có).

## Consequences

- Đơn có mã luôn vào doanh số Team. Cần kiểm tra chỉ còn những đơn thật sự cần người xem.
- Doanh số Trend và Malaysia tăng đúng bằng số đơn được thả, sau lần chạy lại các đơn đang giữ (lệnh một lần, cần người dùng duyệt).
- Mã tên sản phẩm (UMPANREPTILIA…) cũng vào dòng theo mã. Leader nên sửa `utm_source` về mã người chạy, hoặc gắn mã đó cho người.
- **Migration CRM `0062_report_tab`:** thêm bảng mới, không đổi dữ liệu cũ.
- **Webhook worker phải có bản mới.** Worker cũ vẫn giữ đơn như trước, nên không sai số; chỉ chậm.
- **Rollback:** dùng lại image cũ. Binding `code:` đã ghi vẫn đọc được, nhưng image cũ hiện chúng như người lạ. Nên khôi phục từ `pg_dump` nếu cần quay hẳn lại.

## Kiểm chứng

- `crm_domain/test_code_orders.py`:
  - mã lạ vào dòng theo mã;
  - gắn mã thì chuyển sang người cả ở báo cáo và màn Đơn;
  - mã hai người giữ và mã Team khác vẫn giữ;
  - trùng đơn vẫn bị loại;
  - đơn có mã không gọi Facebook.
- `crm_domain/test_report_tabs.py`:
  - thêm, bỏ, Audit;
  - Ads chỉ xem; Team khác bị từ chối;
  - tab người không chức danh Ads xem được báo cáo;
  - cờ `product_like`.
- Các test cũ về giữ đơn được sửa có chủ đích: `test_webcake_order_attribution.py`, `test_webcake_no_fb_source.py`, `test_ads_codes.py`, `test_mixed_platform_simulation.py`.
- e2e `report-tab-picker.spec.ts`: 1440px và 375px; thêm bằng Enter, bỏ bằng ×, Ads không thấy nút, không tràn ngang.
