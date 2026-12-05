# ADR-0124: Mỗi Team có nhiều token Facebook (nhiều BM), thêm/xóa được bất kỳ token và MCC nào

- Status: `Accepted`
- Date: `2026-12-02`
- Deciders: Người dùng, 02/12/2026: "team thái lan có 2 BM nhưng hiện tại chỉ cho phép 1 BM rồi quay lại BM cũ, tôi cần bạn sửa thành giống ladipage doanh số hiện tại (có thể nhập nhiều key pos cùng lúc)". Khi được hỏi về việc xóa Token 1: "quản lý thêm xóa được bất cứ BM nào, tương tự với MCC cũng cập nhật luôn". Người dùng duyệt kế hoạch cùng ngày.
- Related source of truth: [Hợp đồng CRM](../architecture/crm-contract.md), [Hợp đồng chiến dịch Facebook](../architecture/facebook-campaigns-contract.md), [Hợp đồng Facebook Reader](../architecture/facebook-reader-contract.md)
- Related open decision: `Không có`
- Supersedes: Một phần [ADR-0080](0080-leader-team-ad-accounts.md) (mỗi Team chỉ một nguồn token), [ADR-0088](0088-keep-previous-token-and-restore.md) ("token trước" giờ theo từng ô), [ADR-0113](0113-leader-adds-ad-accounts.md) (thêm tài khoản thử từng token), [ADR-0096](0096-google-ads-cost-sync.md) (không gỡ được MCC cuối).
- Superseded by: `Không có`
- Status rationale: Người dùng yêu cầu và duyệt kế hoạch ngày 02/12/2026.

## Context

- Mỗi Team chỉ có một token Facebook (`CampaignConnection.source_id`). Team Thái Lan có 2 BM. Dán token BM2 thì `mirror()` tắt mọi tài khoản token mới không thấy, nên tài khoản BM1 ngừng tính; "Quay lại token trước" chỉ đổi qua lại giữa hai token.
- Màn Doanh số · Ladipage đã cho nhập nhiều khóa POS cùng lúc ([ADR-0111](0111-ladipage-orders-from-pancake-pos.md)). Người dùng muốn token Facebook giống vậy.
- Google đã có nhiều MCC cho một khóa nhưng MCC cuối cùng không gỡ được.
- **Đã chốt, giữ nguyên:** BM chỉ đọc, không gọi API ghi của Meta. Token chỉ nằm trong facebook-reader, gửi lên dưới dạng phong bì mã hóa ở trình duyệt; CRM chỉ lưu revision. Không có token trong DB, audit hay response.

## Decision

1. **Nhiều ô token.** Mỗi Team có Token 1, Token 2… tối đa 10 ô. Token 1 vẫn là `CampaignConnection.source_id`, nên Team đang có token tự thành Token 1, không phải nhập lại. Token 2…N là bảng mới `CampaignToken` (nguồn `team-<12 hex>` riêng ở reader, mỗi nguồn giữ một token trước riêng). Facebook-reader không đổi.
2. **Mỗi tài khoản do một token đọc** (`CampaignAccount.token`, trống = Token 1):
   - Tài khoản hai token cùng thấy do token thêm trước đọc.
   - Token không còn thấy một tài khoản: tài khoản chuyển sang token khác có thấy trong lần liệt kê gần nhất. Chỉ ngừng tính (`available=False`) khi không token nào thấy. Chi phí đã tính giữ nguyên.
   - Mọi lần gọi reader cho CPQC (lượt đọc, đọc lại, công bố, thêm tài khoản tay) dùng token của tài khoản đó; một nhóm chi phí chỉ gom tài khoản cùng token.
3. **Thêm, đổi, quay lại, kiểm tra, xóa từng ô.** CEO hoặc Leader của Team (như đổi token riêng). Server kiểm, nút chỉ ẩn những gì sẽ bị từ chối.
   - Thêm token chỉ khi Team đã có token riêng; Team đang dùng token chung phải lấy token riêng (Token 1) trước.
   - Cùng một token dán vào hai ô: thêm mới thì bị từ chối; đổi token của một ô thành token đã có ở ô khác thì hai ô gộp lại, ô sau bị xóa.
   - Xóa Token 2…N: reader xóa token đó; tài khoản chuyển hoặc ngừng tính theo mục 2.
   - Xóa Token 1 khi còn token khác: Token 2 lên làm Token 1 (audit `facebook_token_promoted`). Xóa khi chỉ còn một token giữ hành vi cũ.
   - Mỗi thay đổi tăng revision của Team và hủy các lượt đang mở, như đổi token trước đây.
4. **Giao diện** CPQC · Nguồn: mỗi token một ô như khóa POS (tên, trạng thái, số tài khoản, danh tính, BM, ô dán token, Kiểm tra quyền, Quay lại token trước, Xóa) và nút "+ Thêm token". Bảng tài khoản có cột Token khi Team có từ hai token.
5. **Google:** gỡ được bất kỳ MCC nào, kể cả MCC cuối. Khóa vẫn giữ; Team không còn MCC thì lượt đọc theo lịch không đọc gì và không báo lỗi; panel hiện "Chưa có MCC nào".

## Alternatives considered

- Giữ một token và gộp tài khoản của token cũ khi đổi: không đọc được BM cũ vì token cũ không còn.
- Một token System User được cấp vào cả hai BM: đúng về kỹ thuật nhưng phụ thuộc cách cấp quyền trên BM; người dùng muốn nhập nhiều token như khóa POS.

## Consequences

- Migration `0064_campaign_tokens` chỉ thêm bảng và cột, không chuyển dữ liệu.
- Rollback: xóa các token thêm (Token 2…N) trước khi quay về bản cũ, để tài khoản của chúng không bị đọc bằng Token 1.
- Audit mới: `facebook_token_added`, `facebook_token_rotated`, `facebook_token_restored`, `facebook_token_removed`, `facebook_token_promoted`; chỉ ghi nguồn, uuid và 8 ký tự đầu revision.
- Test: `crm_domain/test_multi_token.py`, `test_google_mccs.py`; e2e `cpqc-multi-token.spec.ts`, `google-ads-connection.spec.ts`.
