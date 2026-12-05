# ADR-0133: Campaign của Team trên link đơn POS quyết người của đơn

- Status: `Accepted`
- Date: `2026-12-04`
- Deciders: Người dùng, 04/12/2026. Người dùng yêu cầu "CRM thể hiện đúng tên của các nhân sự như sheet", "đảm bảo từ nay về sau cho các case khác, tháng khác, team khác, nhân sự mới đều phải đúng", rồi trả lời "Duyệt, cả đơn đã tính".
- Related source of truth: [CRM contract](../architecture/crm-contract.md), [ADR-0098](0098-webcake-auto-attribution-and-free-combo.md), [ADR-0111](0111-ladipage-orders-from-pancake-pos.md), [ADR-0122](0122-manual-report-tabs-and-code-orders.md), [ADR-0127](0127-utm-nickname-as-ads-code.md), [ADR-0128](0128-erp-only-ads-identity.md), [ADR-0130](0130-pos-marketer-as-ads-code.md)
- Related open decision: `Không có`
- Supersedes: một phần [ADR-0130](0130-pos-marketer-as-ads-code.md): đơn đã tính được chuyển người theo lệnh có Audit, chỉ khi campaign quyết mã.
- Superseded by: `Không có`
- Status rationale: Người dùng duyệt ngày 04/12/2026.

## Context

- Đối chiếu với Sheet các Team ngày 03–04/12/2026 (theo số điện thoại):
  - **Malaysia GG**: Sheet ghi một người cho mọi đơn. CRM đưa các đơn vào "Chưa nhận diện", vì link chỉ có biệt danh (`UMPANREPTILIA`, `2113`, `7221`). Campaign Google trên link (`gad_campaignid`) cho đúng người ở 37/37 đơn.
  - **Thái GG**: campaign khớp người trên Sheet ở 1.507/1.510 đơn, kể cả TNGUYEN, TATDAT, TRANHUY và TRANCONG.
- Tên campaign bắt đầu bằng mã người (`VIETANH - GG - …`). Chi phí Google/Facebook đã chia người theo đúng luật này.
- Link đơn POS có id campaign:
  - Google: `gad_campaignid`;
  - Facebook: `utm_campaign`, `campaign_id`, `utm_id` dạng số, hoặc `utm_content` là id quảng cáo.

## Decision

- **Thứ tự lấy mã Ads của đơn POS:**
  1. ô Ads trong ghi chú form, hoặc trường Leader đã map (không đổi);
  2. **mã của campaign trên link** (mới);
  3. mã trong tên marketer POS (ADR-0130);
  4. chữ đầu `utm_source`, `utm_campaign`, rồi biệt danh (ADR-0127).
- **Mã của campaign:**
  - chỉ tính campaign mà CRM đã đọc từ tài khoản quảng cáo của **chính Team đó** trong khoảng 62 ngày gần nhất: Google qua `GoogleAdsCampaignDay`, Facebook qua `CampaignDay`;
  - id quảng cáo Facebook đổi ra campaign qua bộ nhớ quảng cáo CRM đã có (`WebcakeAdsIdentity`); không gọi thêm Meta;
  - mã là phần đầu tên campaign trước dấu "-", cùng luật với chi phí. Mã phải đúng mẫu mã Ads (3–16 ký tự, có Đ) và không phải ADS, LAN, THAI…;
  - link có hai campaign khác mã, campaign chưa đọc được, hoặc tên campaign không có mã thì bỏ qua lớp này.
  - Bảng campaign của mỗi Team được giữ 10 phút trong bộ nhớ để đọc POS nhanh.
- **Sau khi có mã, luật cũ giữ nguyên:**
  - mã ERP gắn cho người thì vào người đó;
  - mã chưa có người thì vào "Chưa nhận diện" (ADR-0128);
  - luật trùng đơn và danh sách đen không đổi.
- **Đơn đã tính tiền** (người dùng duyệt "cả đơn đã tính"):
  - chạy lệnh `apply_pos_campaigns --team … --from … [--commit]`, mặc định chỉ chạy thử;
  - lệnh chuyển đơn sang người theo mã campaign, chỉ khi **chỉ khác mã Ads**;
  - giữ nguyên tiền và ngày; dòng báo cáo tăng `revision`, tháng được xuất bản lại;
  - màn Đơn hàng đổi tên người theo người mới;
  - mỗi đơn chuyển có Audit `pos_campaign.moved`, ghi binding và mã trước, sau.
- **Lệnh không đụng:**
  - đơn đã tính có thay đổi khác (tiền, ngày, khách): chỉ liệt kê;
  - đơn người duyệt đã quyết;
  - tháng đã qua: lệnh từ chối.
- **Đơn chưa tính** đọc lại qua đường đọc POS thường (ADR-0111).
- Ngoài lệnh này, POS đọc lại một đơn đã tính mà chỉ khác mã thì vẫn giữ người cũ (ADR-0130). Không có đường tự động chuyển tiền đã tính.

## Consequences

- Malaysia GG và Thái GG ra đúng người theo campaign, giống Sheet. Áp cho cả Team mới, tháng mới và nhân sự mới, khi CRM đã đọc chi phí của tài khoản quảng cáo chạy campaign đó.
- Đơn từ tài khoản quảng cáo CRM chưa đọc (ví dụ tài khoản FB Thái ngoài các token hiện có) vẫn đi theo marketer hoặc link. Leader thêm token hoặc tài khoản thì đơn mới tự đúng. Đơn cũ thì chạy lại lệnh, chỉ trong tháng hiện tại.
- Người chạy campaign chưa có Mã Ads trong hồ sơ ERP sẽ nằm ở "Chưa nhận diện · MÃ". Khi ERP điền mã, số đó tự về người (ADR-0128).
- Campaign đặt tên không theo mẫu `MÃ - …` không quyết được người. Khi đó dùng lớp sau.
- Rollback: trả bản trước để ngừng luật cho đơn mới. Đơn đã chuyển giữ binding mới. Audit `pos_campaign.moved` ghi binding cũ để chuyển ngược bằng tay nếu người dùng yêu cầu.
