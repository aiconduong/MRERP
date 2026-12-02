# ADR-0113: Leader thêm tài khoản quảng cáo Facebook bằng ID

- Status: `Accepted`
- Date: `2026-11-28`
- Deciders: Người dùng, 28/11/2026:
  - "ở bên góc phải sẽ có dấu + để thêm tài khoản quảng cáo… lí do cpqc bị lệch chính là vì không được cập nhật tài khoản quảng cáo như sheet, leader thường xuyên cập nhật cái này";
  - "giao diện hiện tại không thay đổi, chỉ thêm button thêm tài khoản + pop up";
  - "Làm thật".
- Related source of truth: [ADR-0080](0080-leader-team-ad-accounts.md), [ADR-0097](0097-cpqc-rule-follows-new-accounts.md), [ADR-0108](0108-every-team-same-automation.md)
- Supersedes: `Không có`
- Superseded by: `Không có`
- Status rationale: CRM chỉ lấy những tài khoản mà token liệt kê. Ngày 18/11, token không còn liệt kê 8 tài khoản EDU (82, 83, 86, 93, 94, 96, 99, 101), nên CRM tự tắt chúng. Sheet của Leader thì dùng danh sách tự cập nhật, vì vậy CPQC hai bên lệch nhau.

## Decision

- Bảng tài khoản ở Cấu hình kết nối → CPQC → Facebook Ads **giữ nguyên**. Chỉ thêm nút **+ Thêm tài khoản** và một popup.
- Leader dán một hoặc nhiều ID, tối đa 20 ID mỗi lần, có hoặc không có `act_`. ID phải gồm 10–20 chữ số.
- CRM đọc từng ID qua bộ đọc Facebook bằng token của Team, lấy tên, tiền tệ và múi giờ. Leader không phải nhập gì thêm. Kết quả theo từng ID:

  | Kết quả | Điều kiện | CRM làm gì |
  |---|---|---|
  | **Đã thêm** | Tài khoản mới, token đọc được | Thêm vào nguồn của Team |
  | **Đã thêm lại** | CRM đã từng tự tắt tài khoản này | Bật lại |
  | **Đã có** | Tài khoản đang được tính | Không làm gì |
  | **Thiếu quyền** | Tài khoản đọc của CRM chưa được gán vào tài khoản trong BM, với quyền "Xem hiệu quả" (ANALYZE) | Không lưu, kèm hướng dẫn cấp quyền |
  | **ID sai** | ID không đúng định dạng | Không lưu |
  | **Chưa thêm được** | Lỗi đọc, hoặc tài khoản đổi tiền tệ/múi giờ so với số đã chốt | Không lưu |

- Tài khoản cũng đang thuộc Team khác vẫn được thêm, kèm nhãn "Chung với …".
- Nếu chưa có tỷ giá tháng cho tiền tệ của tài khoản, CRM báo ngay trong popup.
- Tài khoản vừa thêm được đưa vào quy tắc CPQC tháng này, như tài khoản mới của token (ADR-0097). CRM tạo một đợt đọc lại chi phí **từ ngày 1 của tháng**, chỉ cho các tài khoản vừa thêm. Nếu nguồn đang có đợt đọc khác thì chi phí vào ở lượt CPQC tới.
- Chỉ CEO và Leader của Team được thêm. Server kiểm quyền. Mỗi lần thêm ghi Audit `campaign.source_accounts_manual`.

## Consequences

- Không thêm bảng, không có migration. API: `POST /api/v1/crm/campaigns/source/accounts/` (file `manual_accounts.py`).
- Nếu sau đó token lại không còn liệt kê tài khoản, bước đối chiếu theo token sẽ tắt nó như cũ. Leader thêm lại bằng nút +.
- Ngoài ID, những yếu tố quyết định CRM có đọc được hay không, theo tài liệu Meta:
  - quyền của tài khoản đọc trong BM;
  - tài khoản thuộc BM hay được BM khác chia sẻ (BM kia phải duyệt);
  - trạng thái tài khoản;
  - tiền tệ: cần tỷ giá tháng;
  - múi giờ: quyết định chi phí rơi vào ngày nào;
  - cấp truy cập của ứng dụng (`ads_read`);
  - giới hạn đọc theo từng tài khoản;
  - insights chỉ lấy được trong vòng 37 tháng.
- Chưa làm: lưu tài khoản "Thiếu quyền" để CRM tự thử lại; nút bỏ tài khoản; mục "Đã ngừng đọc". Người dùng chọn giữ nguyên giao diện.

## Kiểm chứng

- `crm_domain/test_manual_accounts.py`:
  - thêm mới, thêm lại tài khoản đã tắt, thiếu quyền (không lưu), đã có, ID sai;
  - đợt đọc bù từ ngày 1 chỉ gồm tài khoản mới;
  - Ads và Team khác bị chặn;
  - danh sách rỗng, quá 20 ID, chưa có token;
  - tài khoản dùng chung với Team khác.
- `apps/mrerp/frontend/e2e/cpqc-add-ad-accounts.spec.ts`:
  - bảng giữ đúng 5 cột;
  - popup hiện đủ các trạng thái;
  - Ads không thấy nút;
  - màn 375px không tràn.
