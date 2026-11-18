# ADR-0088: Giữ một bản token trước và quay lại từ giao diện

- Status: `Accepted`
- Date: `2026-11-18`
- Deciders: Người dùng chốt ngày 18/11/2026: "UI nên cho phép việc quay lại token cũ".
- Related source of truth: [Facebook reader contract](../architecture/facebook-reader-contract.md), [CRM contract](../architecture/crm-contract.md), [vận hành Facebook VPS](../operations/facebook-vps.md)
- Related open decision: `Không có`
- Supersedes: `Không có` (bổ sung [ADR-0038](0038-designated-leader-facebook-configuration.md) và [ADR-0080](0080-leader-team-ad-accounts.md))
- Superseded by: `Không có`
- Status rationale: Giao diện không bao giờ hiện lại token. Vì vậy trước khi đổi token, người dùng không có cách giữ lại token cũ để dự phòng.

## Decision

- **Giữ bản trước khi thay.** Mỗi lần thay token (chung `legacy` hoặc riêng `team-…`), bộ đọc chép token đang dùng sang file `<token>.previous` cùng thư mục bí mật.
  - Ghi atomic, quyền 0600.
  - Chỉ giữ đúng một bản trước, bản mới ghi đè bản cũ hơn.
- **`/configuration/status`** trả thêm `previous {configured, revision, saved_at}`. Chỉ có fingerprint HMAC và thời điểm, không bao giờ có token.
- **Thao tác mới `/configuration/restore {actor, accounts, source?}`** (cùng khoá và giới hạn 60 giây như rotate):
  - Kiểm token trước bằng `ads_read` và `me/adaccounts`. Với `legacy`, token trước phải đọc được đủ các tài khoản đang gắn.
  - Hoán đổi hai file: token đang dùng trở thành token trước. Nhờ vậy có thể đổi qua lại mà không mất token nào.
  - Kiểm tra không đạt thì không đổi file nào.
- **CRM `POST facebook/configuration/` với `action=restore`:**
  - Quyền giống đổi token: token chung thì CEO hoặc Leader được chỉ định; token riêng thì Leader Team hoặc CEO.
  - `adopt_revision` huỷ các lượt đang đọc; token riêng thì đồng bộ lại tài khoản; ghi audit `facebook_source_restored`.
- **`GET facebook/configuration/`** trả `previous {fingerprint (8 ký tự), saved_at}` và `can_restore`, chỉ cho người có quyền đổi token.
- **Giao diện CPQC · Nguồn** thêm dòng "Token trước đó: mã … · thay lúc …" và nút "Quay lại token trước", có bước xác nhận.
- **Xoá token riêng** thì xoá luôn token trước của nguồn đó, không để lại secret mồ côi.

## Consequences

- Đổi nhầm token thì quay lại bằng một lần bấm, không cần xin lại token cũ.
- Máy chủ giữ thêm một token trong thư mục bí mật (cùng mức bảo vệ với token đang dùng).
- Lần đầu chuyển Team sang "Dùng token riêng cho Team" thì chưa có token trước. Đường quay lại lúc đó là "Xóa token riêng" để về token chung.
- Rollback: đặt lại image reader và crm-backend trước đó. File `.previous` để lại không ảnh hưởng gì.

## Bổ sung 18/11/2026: một nút "Đổi token" cho mỗi Team

Người dùng chốt: mỗi Team có nguồn riêng, nên màn CPQC · Nguồn chỉ còn **một nút "Đổi token"** cho token của chính Team.

- Team đang dùng token chung mà bấm "Đổi token" thì được tách thành token riêng (`mode=create`). Token mới không cần đọc đủ tài khoản của token chung; tài khoản của Team là đúng danh sách token mới thấy. Các Team khác và token chung không bị ảnh hưởng.
- Team đã có token riêng mà bấm "Đổi token" thì thay token riêng đó, và token cũ được giữ làm "token trước".
- Bỏ nút "Dùng token riêng cho Team" và "Xóa token riêng". Sau lần đổi đầu tiên, "Quay lại token trước" đưa Team về lại token chung (`previous.kind = shared`), dùng chung đường xử lý `back_to_shared` với thao tác xoá token riêng cũ. Lúc đó các tài khoản token chung đọc được sẽ được tính lại.
- Bỏ dòng nhắc "… tài khoản không tính được CPQC …" dưới bảng tài khoản (bảng đã ghi trạng thái từng tài khoản) và dòng chữ cuối menu trái của CRM.
- Bước kiểm tra token khi lưu hoặc quay lại dùng bộ giãn nhịp riêng (`MetaClient(pacer=RequestPacer())`), không xếp hàng sau các request đọc chi phí. Ngày 18/11, một lượt lưu token trùng lúc lấy CPQC đã quá hạn 25 giây và bị huỷ.

## Bổ sung 18/11/2026: luôn giữ hai token mới nhất

Người dùng chốt: "Token trước đó" luôn là token Team dùng ngay trước token hiện tại; điền token mới là áp dụng ngay; chỉ đổi qua lại giữa hai token mới nhất.

- Quay từ token riêng về token chung **không còn xoá token riêng**. Token riêng trở thành "token trước", bấm lần nữa là Team dùng lại nó (`back_to_own`).
- "Token trước đó" được xác định từ lần chuyển gần nhất của Team (`switch_target`, đọc audit `facebook_source_created/restored/rotated/removed`):
  - vừa tách khỏi token chung, hoặc vừa quay lại token riêng từ token chung → token trước là token chung;
  - vừa quay về token chung → token trước là token riêng đã giữ;
  - vừa thay token riêng → token trước là bản reader giữ ở `.previous`.
- Điền token mới khi Team đang ở token chung mà còn giữ một token riêng cũ: token mới được dùng ngay, token trước là token chung, token riêng cũ bị xoá khỏi máy chủ (`drop_kept_own`). Nhờ vậy chỉ còn hai token mới nhất.
- Quyền: quay về token riêng đã giữ là thay đổi của Team (Leader Team hoặc CEO); các trường hợp khác cần quyền của nguồn đang dùng.

## Sửa 18/11/2026: bốn lỗi khi đổi token qua lại

Người dùng yêu cầu kiểm tra kỹ việc đổi token với nhiều vai trò, rồi duyệt "Sửa cả 4". Bộ test `crm_domain/test_token_switch_matrix.py` chạy CRM cùng đúng code `Configuration` của reader và tìm ra bốn lỗi:

- **Token Team cũ nhất không bị xoá.** `drop_kept_own` gọi `remove` ngay sau khi cùng người đó vừa lưu token, nên giới hạn một lần mỗi phút của reader từ chối và lỗi bị bỏ qua. Sửa: `remove` không còn bị giới hạn này, vì việc xoá không gọi Meta và chỉ CRM gọi được qua mTLS sau khi kiểm quyền.
- **Dán lại đúng token đang dùng làm mất token trước.** Sửa: reader không ghi gì khi token mới trùng token hiện tại.
- **Về token chung mà tài khoản chỉ token riêng đọc được vẫn được tính.** Sửa: `back_to_shared` tắt `available` của các tài khoản token chung không liệt kê được. Nếu không liệt kê được do lỗi Meta thì giữ nguyên như cũ.
- **Token có quyền ghi chỉ báo "Không hoàn tất lấy dữ liệu".** Sửa: CRM có thông báo riêng cho mã `unsafe_permissions`.

Giữ nguyên các giới hạn sau:
- Mỗi người một lần lưu hoặc khôi phục mỗi phút. CEO đổi hai Team trong cùng một phút thì Team sau bị từ chối.
- Hai người cùng lưu một lúc thì người sau được báo thử lại.

Bản sửa phải triển khai cả reader lẫn CRM. Nếu chỉ triển khai CRM thì token cũ vẫn chưa được xoá.
