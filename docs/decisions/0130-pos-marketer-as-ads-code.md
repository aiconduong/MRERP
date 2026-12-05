# ADR-0130: Người chạy Ads (marketer) của đơn POS là một lớp nhận diện mã Ads

- Status: `Accepted`
- Date: `2026-12-03`
- Deciders: Người dùng, 03/12/2026. Người dùng hỏi vì sao CRM không gán người chuẩn như Sheet Thái, rồi trả lời "Làm đi" và "được, nhưng không xóa setting hiện tại, coi như là thêm 1 lớp filter".
- Related source of truth: [CRM contract](../architecture/crm-contract.md), [ADR-0098](0098-webcake-auto-attribution-and-free-combo.md), [ADR-0111](0111-ladipage-orders-from-pancake-pos.md), [ADR-0127](0127-utm-nickname-as-ads-code.md), [ADR-0128](0128-erp-only-ads-identity.md)
- Related open decision: `Không có`
- Supersedes: `Không có`
- Superseded by: `Không có`
- Status rationale: Người dùng duyệt ngày 03/12/2026.

## Context

- CRM đọc đơn LadiPage từ Pancake POS (ADR-0111). CRM lấy mã Ads theo thứ tự: ô Ads trong ghi chú form, rồi chữ đầu `utm_source` trên link (ADR-0127).
- Sheet Thái gán đơn cho người theo trường `marketer` của đơn POS, tức người chạy Ads mà POS gán cho đơn. Sheet không nhìn link.
- Đối chiếu 279 đơn ngày 02/12 theo số điện thoại: 247 đơn (88,5%) có `marketer` trùng người trên Sheet. Chỉ 63% link bắt đầu bằng mã người.
- Năm người Thái không ghi mã lên link: link của họ là biệt danh hoặc tên sản phẩm (`187`, `SS2`, `GOC`, `HLKK`, `REN05`…), hoặc không có `utm_source`. Tên `marketer` của họ trên POS thì có mã, ví dụ "Nguyễn Tất Đạt TATDAT ADS GG THÁI LAN".
- Ở Malaysia và Trend, tên `marketer` là tên người, không có mã ("Adam Stepien", "Đinh Sơn").

## Decision

- **Thêm một lớp, không bỏ lớp cũ.** Đơn POS lấy mã Ads theo thứ tự:
  1. ô Ads trong ghi chú form, hoặc trường Leader đã map (không đổi);
  2. **mã trong tên `marketer` của đơn POS** (mới);
  3. chữ đầu `utm_source`, `utm_campaign`, rồi biệt danh (ADR-0127, không đổi).
- **Mã trong tên marketer:**
  - là một từ viết hoa gồm chữ và số, 3–16 ký tự (cùng mẫu với mã trên link, có Đ);
  - không tính các từ ADS, LAN, THAI, MKT, TEST, SALE, PAGE, SHOP, TEAM, LEADER, ADMIN, FFM;
  - phải có đúng một từ như vậy. Không có, hoặc có hai từ trở lên, thì bỏ qua lớp này và dùng link như cũ.
  - Ví dụ: "BHANH -  FB ADS THÁI LAN" ra BHANH; "Hưng Minh" và "Trần Thị Nguyện" không ra mã nào.
- **Sau khi có mã, mọi luật cũ giữ nguyên:**
  - mã được ERP gắn cho người thì vào người đó;
  - mã chưa có người vào dòng "Chưa nhận diện" (ADR-0128);
  - luật trùng đơn và danh sách đen không đổi.
- **Đơn đã tính tiền thì không tự chuyển người.**
  - POS đọc lại một đơn đã tính, nếu chỉ khác mã Ads thì giữ nguyên người cũ và bản đã lưu. Đơn không bị đánh dấu xung đột.
  - Đơn khác cả tiền, ngày hoặc khách thì vẫn là xung đột như trước.
- **Đơn chưa tính** (bị loại vì thiếu mã, đang chờ, đang giữ) đọc lại theo luật mới qua đường đọc POS thường (ADR-0111).
- **Lệnh `apply_pos_marketers --team … --from … [--commit]`:**
  - đọc lại đơn POS của tháng hiện tại một lần;
  - chạy ở history worker, vì chỉ worker đó gọi được POS;
  - đưa đơn chưa tính về chờ xử lý lại;
  - đơn đã tính chỉ liệt kê "mã cũ → mã mới", không đổi;
  - không đụng đơn người duyệt đã quyết;
  - từ chối tháng đã qua.

## Consequences

- Thái: đơn của TATDAT, TRANHUY, TRANCONG có mã ngay. Số của họ nằm ở "Chưa nhận diện" cho tới khi hồ sơ ERP điền Mã Ads (ADR-0121/0128), rồi tự về người.
- HUNGTHAID ("Hưng Minh") và TNGUYEN ("Trần Thị Nguyện") vẫn đi theo link, vì tên POS của họ không có mã. Muốn khớp thì đổi tên marketer trên POS cho có mã, như những người khác.
- Malaysia và Trend không đổi, vì tên marketer không có mã.
- Đơn đã tính tiền trước ngày này giữ người cũ. Chuyển các đơn đó là một quyết định riêng của người dùng.
- Rollback: trả bản trước. Đơn đã đọc lại theo luật mới giữ kết quả mới, có Audit `webcake_webhook.pos_updated`.
