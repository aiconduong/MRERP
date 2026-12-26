# ADR 20261226: Trello và Tài sản dưới mrecom.vn, đăng nhập một lần bằng ERP

Đưa Trello về `trello.mrecom.vn` và Tài sản về `taisan.mrecom.vn`, dùng chung thanh sản phẩm và đăng nhập bằng tài khoản ERP. Code và dữ liệu của hai phần vẫn ở kho riêng.

- Status: `Proposed`
- Date: `2026-12-26`
- Deciders: `Chủ sản phẩm (chờ duyệt)`
- Related source of truth: [identity-and-authorization.md](../architecture/identity-and-authorization.md), [people-authorization-matrix.md](../architecture/people-authorization-matrix.md), [ecosystem-integration.md](../architecture/ecosystem-integration.md)
- Related open decision: `OD-01, OD-02, OD-03 và OD-11 (phần ASSETCONTROL/MREKANBAN); OD-18`
- Supersedes: `Khi được duyệt: phần "Trello và Tài sản mở tab mới" ở mục 2 của ADR thanh ngang sản phẩm 26/12/2026`
- Superseded by: `Không có`
- Status rationale: `Chủ sản phẩm đã chốt quyền của Admin hệ thống trong Tài sản (người đề xuất chuyển lời ngày 26/12/2026); bốn mục còn mở và luồng đăng nhập chưa có xác nhận`

## Context

**Đã chốt:**

- Baseline hiện hành: chỉ CEO và Leader vào Tài sản (ASSETCONTROL). ADR này đề xuất thêm Admin hệ thống.
- ERP mặc định cấp quyền vào Trello (MREKANBAN) cho CEO, Leader và chức danh Test; có thể cấp thêm cho từng người theo [ADR-0178](0178-personal-permission-grants-and-tech-title.md).
- Product đích tự kiểm quyền nghiệp vụ ở server. Không product nào đọc database của product khác.
- Không truyền access token qua URL, không tự thiết kế backdoor.

**Hiện trạng:**

- ERP và CRM đã dùng chung phiên ([ADR-0069](0069-native-identity-vps-crm-access.md)). Trello và Tài sản là một ứng dụng Django, có tài khoản riêng, tên miền khác và phải đăng nhập lại.
- Quyền ở ERP mới quyết định việc hiện liên kết. Người có tài khoản riêng vẫn mở thẳng được Trello hoặc Tài sản.
- [Thanh ngang sản phẩm](20261226-thanh-ngang-san-pham-nexora.md) đã có ở ERP và CRM, chưa có ở Trello và Tài sản.

**Chưa quyết định:** xem mục "Remaining open questions".

## Decision drivers

- Người dùng thấy một hệ thống: một lần đăng nhập, một thanh sản phẩm.
- Quyền vào product phải bị chặn thật ở server.
- Kho bí mật không bị ảnh hưởng khi ERP hoặc CRM có lỗi.
- Không mất tính năng, không viết lại những gì đang chạy.
- Quay lại được đăng nhập cũ trong lúc chuyển.

## Options considered

| Phương án | Ưu điểm | Nhược điểm |
|---|---|---|
| **A. Địa chỉ con, giữ hai kho mã (đề xuất)** | Tách origin với ERP; đổi ít code; quay lại dễ | Phải làm thanh sản phẩm và giao diện ở cả hai kho |
| B. `mrecom.vn/trello` và `mrecom.vn/tai-san` | Đúng một địa chỉ | Kho bí mật chung origin với ERP; dễ trùng tên cookie và đường dẫn |
| C. Nhúng trang cũ bằng iframe | Nhanh | Phải bỏ chặn nhúng, tăng rủi ro clickjacking |
| D. Viết lại trong MRERP | Một kho mã | Khối lượng lớn, dễ mất tính năng, trái ranh giới product |

## Decision

Đề xuất phương án A, có hiệu lực khi ADR này được chấp nhận.

### 1. Địa chỉ và điều hướng

1. Trello ở `trello.mrecom.vn`, Tài sản ở `taisan.mrecom.vn`.
2. Bốn sản phẩm có cùng thanh ngang và chuyển trong cùng tab. Server chỉ trả sản phẩm mà người đó được vào.
3. Trang người dùng ở địa chỉ cũ được chuyển hướng sang địa chỉ mới. **Các đường dẫn máy gọi máy, gồm kết nối MKT Login trên máy nhân viên, vẫn chạy ở địa chỉ cũ** cho tới khi mọi máy đã cập nhật.

### 2. Ai được vào

| Sản phẩm | Điều kiện ở ERP | Kiểm tiếp ở product đích |
|---|---|---|
| Tài sản | Còn làm việc, tài khoản mở, có `people_domain.access_assetcontrol` **và** là CEO, Leader hoặc Admin hệ thống | Quyền theo Team, tài nguyên và Kho bí mật như hiện nay |
| Trello | Còn làm việc, tài khoản mở, có `people_domain.access_kanban` | Thành viên không gian và bảng như hiện nay |

- Admin hệ thống là tài khoản quản trị ERP (`is_superuser`); chức danh Tech hoặc vai trò thêm không tính là Admin. **Đã chốt ngày 26/12/2026:** nhóm này vào Tài sản và có toàn quyền ở đó, kể cả xem và sửa Kho bí mật. OD-18 đóng khi ADR được chấp nhận.
- Cấp riêng `access_assetcontrol` cho người ngoài ba nhóm trên bị từ chối ở server.
- Toàn quyền của Admin hệ thống được cấp bằng cách ghép với một tài khoản quản trị (`is_superuser`) riêng của người đó ở Tài sản, trong danh sách ghép có người duyệt. ERP không tự nâng quyền tài khoản ở Tài sản; tài khoản dùng chung không được ghép. Mỗi lần mở Kho bí mật vẫn ghi nhật ký như hiện nay.
- Có quyền vào Trello nhưng chưa thuộc bảng nào thì hiện hướng dẫn liên hệ người quản lý bảng, không tự thêm vào bảng.

### 3. Đăng nhập

1. Product đích tạo `state` gắn với trình duyệt rồi chuyển người dùng sang ERP.
2. ERP dùng phiên đang có hoặc hiện form đăng nhập, sau đó kiểm điều kiện ở mục 2.
3. ERP trả về một mã dùng một lần, hết hạn sau 60 giây, chỉ gửi tới địa chỉ nhận đã khai báo chính xác.
4. Server của product đích đổi mã với ERP qua yêu cầu có chữ ký, dùng khóa riêng cho mục đích này. ERP chỉ trả UUID nhân sự, tên hiển thị và quyền vào product.
5. Product đích tạo phiên riêng. Cookie chỉ thuộc đúng địa chỉ đó, không đặt cho toàn bộ `.mrecom.vn`.
6. Product đích hỏi lại ERP ít nhất mỗi 5 phút khi đang dùng. Khóa tài khoản, nghỉ việc hoặc mất quyền thì phiên bị đóng.
7. Phiên ERP trên máy tính giữ 7 ngày ([ADR-0187](0187-computer-stays-signed-in-7-days.md)). Vì vậy, mỗi lần mở phiên mới ở Tài sản, ERP chỉ cấp mã khi mật khẩu vừa được nhập trong 10 phút; quá thời gian này thì phải **nhập lại mật khẩu ERP**. Giới hạn không thao tác hiện có của Tài sản giữ nguyên, và hết giới hạn cũng mở phiên mới theo luật này.
8. Đang "Xem như" người khác ở ERP thì không được mở Trello hoặc Tài sản.

### 4. Tài khoản cũ

- Tài khoản cũ được gắn với UUID nhân sự ERP theo danh sách có người duyệt. Không tự ghép theo tên, email hoặc mã nhân sự.
- Tài khoản chưa ghép không vào được bằng ERP. Tài khoản dùng chung không được ghép.
- Sau khi tắt đăng nhập cũ, thông tin đăng nhập cũ được xóa theo runbook có duyệt.

## Remaining open questions

| Câu hỏi | Đề xuất |
|---|---|
| ERP không trả lời thì phiên đang mở xử lý thế nào (OD-02)? | Tài sản đóng khi quá 5 phút không kiểm được; Trello cho dùng tiếp tối đa 30 phút |
| Ai giữ đường vào khẩn cấp của Tài sản (OD-03)? | Một tài khoản do CEO giữ, có nhật ký, thử định kỳ |
| Giữ đăng nhập cũ bao lâu? | 2 tuần sau khi mọi người đã vào được bằng ERP |
| Người đang dùng Trello nhưng chưa có tài khoản ERP? | Cấp tài khoản ERP trước khi tắt đăng nhập cũ |

## Consequences

### Positive

- Một lần đăng nhập và một thanh sản phẩm cho cả bốn phần.
- Khóa hoặc cho nghỉ ở ERP có hiệu lực ở mọi product.
- Nhật ký gắn với từng người.

### Negative / trade-offs

- ERP ngừng thì không đăng nhập mới được vào Trello và Tài sản, trừ đường khẩn cấp.
- Hai kho mã phải phát hành phối hợp ở bước chuyển địa chỉ.

### Risks and mitigations

- **Các địa chỉ con cùng site:** `SameSite` không chặn yêu cầu giữa chúng. Mỗi product phải kiểm CSRF và `Origin` chính xác, không tin `*.mrecom.vn`.
- **Ghép nhầm tài khoản:** duyệt danh sách trước, mỗi UUID chỉ gắn một tài khoản, có nhật ký và gỡ được.
- **Mất kết nối MKT Login:** giữ đường dẫn máy ở địa chỉ cũ và theo dõi trước khi tắt.

## Security and authorization impact

- ERP quyết định danh tính và quyền vào product; product đích giữ quyền thao tác, phạm vi và từng bản ghi.
- Mã dùng lại, hết hạn, sai địa chỉ nhận, sai `state` hoặc sai chữ ký đều bị từ chối.
- Ghi nhật ký đăng nhập, từ chối, ghép/gỡ tài khoản và dùng đường khẩn cấp. Không ghi mã, khóa hoặc mật khẩu.

## Data and contract impact

- MRERP sở hữu Employee UUID. Product đích chỉ lưu UUID và liên kết tới tài khoản của mình.
- Hợp đồng gồm ba thao tác: xin mã, đổi mã, kiểm lại trạng thái; có số phiên bản.
- Không chép database, mật khẩu hoặc nội dung Kho bí mật giữa các product.

## Rollout and rollback

1. Thêm thanh sản phẩm và giao diện vào Trello, Tài sản trên bản dev; chưa đổi đăng nhập.
2. Làm hợp đồng đăng nhập ở hai kho, mặc định tắt (`MRERP_SSO_CONFIG` ở ERP, `ZUZU_ERP_SSO_CONFIG` ở Trello và Tài sản để trống); ghép tài khoản bằng lệnh `erp_link` từ danh sách đã duyệt, trước hết với tài khoản thử.
3. Mở cho một nhóm nhỏ, giữ đăng nhập cũ song song.
4. Duyệt danh sách ghép toàn bộ, bật hai địa chỉ mới và chuyển hướng trang người dùng.
5. Thử đường khẩn cấp và quay lui, sau đó mới tắt đăng nhập cũ.

Mỗi lần lên production cần chủ sản phẩm đồng ý riêng. Quay lui bằng cách tắt đăng nhập ERP ở product đích, bật lại form cũ và trả liên kết về địa chỉ cũ; UUID đã ghép được giữ lại. Từ khi thông tin đăng nhập cũ bị xóa, quay lui về form cũ cần đặt lại mật khẩu.

## Validation

- Tài sản: CEO, Leader và Admin hệ thống vào được; Staff, Test, Tech không phải Admin và người được cấp quyền riêng sai quy định bị từ chối, kể cả khi gõ thẳng địa chỉ.
- Admin hệ thống ghép với tài khoản quản trị ở Tài sản có toàn quyền, kể cả Kho bí mật; ghép với tài khoản thường thì không tự có thêm quyền.
- Trello: CEO, Leader, Test và người được cấp quyền vào được; người khác bị từ chối; ngoài bảng thì không đọc được bảng.
- Khóa tài khoản, nghỉ việc và thu hồi quyền đóng phiên trong tối đa 5 phút.
- Mã dùng lại, mã hết hạn, sai địa chỉ nhận, sai `state` và "Xem như" bị từ chối.
- Mở phiên Tài sản khi mật khẩu ERP nhập đã quá 10 phút thì phải nhập lại, kể cả sau khi hết giới hạn không thao tác.
- Máy MKT Login chưa cập nhật vẫn kết nối được.
- Quay lui được thử trên bản dev trước khi lên production.

## Documentation updates

Khi được chấp nhận: cập nhật mục 2, 7 và 8 của tài liệu Identity, ma trận quyền People, tài liệu tích hợp, các OD liên quan; thêm runbook ghép tài khoản, quay lui và đường khẩn cấp. Kho ASSETCONTROL cập nhật tài liệu của mình trong thay đổi riêng.

## Approval record

- Người chấp nhận: `Chưa có`
- Ngày chấp nhận: `Chưa có`
- Bằng chứng/xác nhận: `Chờ chủ sản phẩm duyệt`
