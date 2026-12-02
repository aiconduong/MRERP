# ADR-0121: Mã Ads trong hồ sơ nhân sự ERP

- Status: `Accepted`
- Date: `2026-12-02`
- Deciders: Người dùng, 02/12/2026. Bối cảnh: đơn của Team mới (Thái Lan, Malaysia) không nhận diện được vì mã Ads trên form (BHANH, TIENHOC…) không khớp ai. Người dùng chọn "Thêm ô vào hồ sơ ERP", rồi chọn "HR và Leader" và "Theo ERP".
- Related source of truth: [ADR-0096](0096-google-ads-cost-sync.md) (bảng Mã Ads của Team), [ADR-0098](0098-webcake-auto-attribution-and-free-combo.md), [ADR-0114](0114-webcake-orders-by-erp-profile.md), [ADR-0118](0118-ads-code-typo-fix.md)
- Supersedes: `Không có`. Bảng Mã Ads của CRM vẫn dùng; mã trong ERP tự điền vào bảng đó.
- Superseded by: `Không có`

## Bối cảnh

- Ngày 22/10/2026, mã nhân sự ERP đổi sang dạng MRE###. Trước đó, mã nhân sự của EDU chính là mã Ads (LINHTX…), và CRM vẫn nhớ các mã cũ này qua lịch sử nhận diện chiến dịch.
- Hồ sơ ERP chưa có ô nào ghi mã Ads. Team mới chỉ nhận diện được khi Leader điền bảng Mã Ads trong CRM: Trend đã điền 15 mã; Thái Lan và Malaysia chưa điền.
- Đơn bị giữ ở "Mã Ads trên form chưa khớp nhân sự": Thái Lan 1.436 đơn, Malaysia 53 đơn (từ 30/11).

## Decision

- **Ô mới:** `Employee.ads_code` trong hồ sơ ERP, hiện dưới tên "Mã Ads".
  - Gồm 2–20 chữ, số hoặc dấu `_` (cùng luật với bảng mã CRM, nên ĐAIGG hợp lệ). Tự viết hoa. Để trống nghĩa là không có mã.
  - Trong một Team, mỗi mã chỉ thuộc một người, tính cả người đã nghỉ (mã không cấp lại). Team khác được dùng trùng mã.
- **Người được sửa:** HR, CEO và Admin sửa mọi người. Leader sửa người trong Team mình, như ô Chức danh. Nhân sự không tự sửa. Mỗi lần sửa có trong nhật ký hồ sơ.
- **Gửi sang CRM:** ngữ cảnh ERP gửi CRM có thêm `ads_code` cho nhân sự đang làm và người đã nghỉ.
- **CRM tự điền bảng Mã Ads:** mỗi khi đọc ngữ cảnh ERP (lúc người dùng mở CRM, hoặc lúc worker đọc), CRM đưa mã trong ERP vào bảng `AdsCodeAlias` của Team. Mọi nơi đang dùng bảng này đều nhận mã mới: đơn Webcake, LadiPage, POS, chi phí GG/FB và báo cáo.
  - **Theo ERP:** dòng CRM có cùng mã nhưng gắn người khác sẽ đổi sang người ERP ghi. Có Audit `ads_code_erp_set` lưu người cũ.
  - Dòng lấy từ ERP được đánh dấu (`created_by` là giá trị cố định `ERP_SOURCE`). Xóa hoặc đổi mã trong ERP thì dòng đó đổi theo.
  - Dòng Leader tự thêm ở CRM với mã ERP không ghi thì giữ nguyên.
  - Chỉ đụng tới Team có danh sách người trong ngữ cảnh. Nếu ERP chưa gửi `ads_code` (bản ERP cũ) thì CRM không thay đổi gì.
  - Không có gì đổi thì không ghi. Có lỗi thì bỏ qua, không chặn đăng nhập và không chặn worker.
- **Màn bảng Mã Ads của CRM:** dòng từ ERP ghi "từ hồ sơ ERP · sửa trong hồ sơ" và không gỡ được ở CRM (server từ chối).
- **Đơn đang bị giữ:** đơn bị giữ vì "Mã Ads trên form chưa khớp nhân sự" vẫn được thử lại tự động (chậm nhất 1 giờ một lần). Có mã rồi thì đơn tự nhận diện, không cần làm gì thêm.

## Consequences

- HR hoặc Leader điền mã một lần trong hồ sơ; Team mới không phải nhớ điền bảng ở CRM.
- Bảng Mã Ads của CRM vẫn là nơi đọc duy nhất, nên không phải sửa các chỗ đang đọc bảng này.
- Migration ERP `people_domain.0015_employee_ads_code`: thêm ô, kèm ràng buộc duy nhất `(team, ads_code)` khi mã khác rỗng. Mọi hồ sơ bắt đầu với ô trống, nên không có gì đổi cho tới khi có người điền.
- Thứ tự deploy: ERP trước, CRM sau. Làm ngược lại vẫn an toàn, vì CRM bỏ qua khi ERP chưa gửi `ads_code`.

## Kiểm chứng

- ERP `people_domain/test_ads_code.py`:
  - HR điền, xóa, tự viết hoa, mã sai bị từ chối;
  - trùng mã trong Team bị từ chối, kể cả với người đã nghỉ; Team khác dùng được;
  - Leader chỉ sửa người trong Team mình; nhân sự không tự sửa;
  - ngữ cảnh CRM có `ads_code`.
- Toàn bộ `people_domain` qua.
- CRM `crm_domain/test_erp_ads_codes.py`:
  - mã ERP vào bảng và luật nhận diện đơn nhận ra người đó;
  - ERP thắng dòng CRM gắn người khác;
  - đổi hoặc xóa mã trong ERP thì bảng đổi theo;
  - dòng Leader tự thêm vẫn giữ;
  - Team ngoài ngữ cảnh và ERP chưa gửi `ads_code` thì không đụng tới;
  - người đã nghỉ giữ mã;
  - màn CRM đánh dấu dòng từ ERP và không cho gỡ;
  - có lỗi thì không chặn.
