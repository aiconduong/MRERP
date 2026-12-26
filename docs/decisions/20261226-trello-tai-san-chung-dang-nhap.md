# ADR 20261226: Trello và Tài sản dưới mrecom.vn, đăng nhập một lần bằng ERP

Đưa Trello về `trello.mrecom.vn` và Tài sản về `taisan.mrecom.vn`, dùng chung thanh sản phẩm và đăng nhập bằng tài khoản ERP. Code và dữ liệu của hai phần vẫn ở kho riêng.

- Status: `Accepted`
- Date: `2026-12-26`
- Deciders: `Chủ sản phẩm`
- Related source of truth: [identity-and-authorization.md](../architecture/identity-and-authorization.md), [people-authorization-matrix.md](../architecture/people-authorization-matrix.md), [ecosystem-integration.md](../architecture/ecosystem-integration.md)
- Related open decision: `OD-01, OD-02, OD-03 và OD-11 (phần ASSETCONTROL/MREKANBAN); OD-18`
- Supersedes: `Phần "Trello và Tài sản mở tab mới" ở mục 2 của ADR thanh ngang sản phẩm 26/12/2026`
- Superseded by: `Không có`
- Status rationale: `Chủ sản phẩm duyệt toàn bộ ngày 26/12/2026, người đề xuất chuyển lời: "sếp duyệt hết rồi". Bật trên production vẫn cần đồng ý riêng từng lần`

## Context

**Đã chốt:**

- Trước ADR này chỉ CEO và Leader vào Tài sản (ASSETCONTROL). ADR này thêm Admin hệ thống.
- ERP mặc định cấp quyền vào Trello (MREKANBAN) cho CEO, Leader và chức danh Test; có thể cấp thêm cho từng người theo [ADR-0178](0178-personal-permission-grants-and-tech-title.md).
- Product đích tự kiểm quyền nghiệp vụ ở server. Không product nào đọc database của product khác.
- Không truyền access token qua URL, không tự thiết kế backdoor.

**Hiện trạng:**

- ERP và CRM đã dùng chung phiên ([ADR-0069](0069-native-identity-vps-crm-access.md)). Trello và Tài sản là một ứng dụng Django, có tài khoản riêng, tên miền khác và phải đăng nhập lại.
- Quyền ở ERP mới quyết định việc hiện liên kết. Người có tài khoản riêng vẫn mở thẳng được Trello hoặc Tài sản.
- [Thanh ngang sản phẩm](20261226-thanh-ngang-san-pham-nexora.md) đã có ở ERP và CRM, chưa có ở Trello và Tài sản.

## Decision drivers

- Người dùng thấy một hệ thống: một lần đăng nhập, một thanh sản phẩm.
- Quyền vào product phải bị chặn thật ở server.
- Kho bí mật không bị ảnh hưởng khi ERP hoặc CRM có lỗi.
- Không mất tính năng, không viết lại những gì đang chạy.
- Quay lại được đăng nhập cũ trong lúc chuyển.

## Options considered

| Phương án | Ưu điểm | Nhược điểm |
|---|---|---|
| **A. Địa chỉ con, giữ hai kho mã (đã chọn)** | Tách origin với ERP; đổi ít code; quay lại dễ | Phải làm thanh sản phẩm và giao diện ở cả hai kho |
| B. `mrecom.vn/trello` và `mrecom.vn/tai-san` | Đúng một địa chỉ | Kho bí mật chung origin với ERP; dễ trùng tên cookie và đường dẫn |
| C. Nhúng trang cũ bằng iframe | Nhanh | Phải bỏ chặn nhúng, tăng rủi ro clickjacking |
| D. Viết lại trong MRERP | Một kho mã | Khối lượng lớn, dễ mất tính năng, trái ranh giới product |

## Decision

Chọn phương án A.

### 1. Địa chỉ và điều hướng

1. Trello ở `trello.mrecom.vn`, Tài sản ở `taisan.mrecom.vn`.
2. Bốn sản phẩm có cùng thanh ngang và chuyển trong cùng tab. Server chỉ trả sản phẩm mà người đó được vào.
3. Trang người dùng ở địa chỉ cũ được chuyển hướng sang địa chỉ mới. **Các đường dẫn máy gọi máy, gồm kết nối MKT Login trên máy nhân viên, vẫn chạy ở địa chỉ cũ** cho tới khi mọi máy đã cập nhật.

### 2. Ai được vào

| Sản phẩm | Điều kiện ở ERP | Kiểm tiếp ở product đích |
|---|---|---|
| Tài sản | Còn làm việc, tài khoản mở, có `people_domain.access_assetcontrol` **và** là CEO, Leader hoặc Admin hệ thống | Quyền theo Team, tài nguyên và Kho bí mật như hiện nay |
| Trello | Còn làm việc, tài khoản mở, có `people_domain.access_kanban` | Thành viên không gian và bảng như hiện nay |

**Nhân sự và quyền theo ERP** (người dùng chốt 26/12/2026). Mỗi lần đăng nhập và mỗi lần kiểm lại, ERP gửi vai trò và Team; product đích áp như sau:

| Ở ERP | Trello | Tài sản |
|---|---|---|
| CEO, Admin hệ thống | Toàn quyền | Toàn quyền, kể cả Kho bí mật |
| Leader | Quản lý workspace của Team mình dẫn dắt; thành viên ở Team còn lại của mình | Xem tài nguyên Team mình dẫn dắt; quyền thao tác và Kho bí mật chỉ khi CEO cấp ở Tài sản |
| Test, hoặc người được cấp riêng quyền vào Trello | Thành viên workspace của Team mình | Không vào được |

- Quyền ngoài Team cấp tay tại Trello hoặc Tài sản được giữ. Khi ERP đổi, chỉ gỡ phần ERP đã cấp.
- Team ERP nối với workspace và Team ở Tài sản bằng danh sách có người duyệt (lệnh `erp_team`), không tự nối ngoài danh sách. Team chưa nối thì không cấp gì.
- Leader bị khóa hoặc thu hồi bằng tay ở Tài sản thì ERP không tự mở lại.

- Admin hệ thống là tài khoản quản trị ERP (`is_superuser`); chức danh Tech hoặc vai trò thêm không tính là Admin. **Đã chốt ngày 26/12/2026:** nhóm này vào Tài sản và có toàn quyền ở đó, kể cả xem và sửa Kho bí mật. OD-18 đóng.
- Cấp riêng `access_assetcontrol` cho người ngoài ba nhóm trên bị từ chối ở server.
- Toàn quyền của CEO và Admin hệ thống được áp và gỡ theo ERP, có nhật ký. Mỗi lần mở Kho bí mật vẫn ghi nhật ký như hiện nay.
- ERP chỉ đưa người vào workspace. Vào từng bảng vẫn do người quản lý workspace thêm.

### 3. Đăng nhập

1. Product đích tạo `state` gắn với trình duyệt rồi chuyển người dùng sang ERP.
2. ERP dùng phiên đang có hoặc hiện form đăng nhập, sau đó kiểm điều kiện ở mục 2.
3. ERP trả về một mã dùng một lần, hết hạn sau 60 giây, chỉ gửi tới địa chỉ nhận đã khai báo chính xác.
4. Server của product đích đổi mã với ERP qua yêu cầu có chữ ký, dùng khóa riêng cho mục đích này. ERP chỉ trả UUID nhân sự, mã nhân sự, tên hiển thị, vai trò (Admin, CEO, Leader, thành viên) và các Team đang hoạt động của người đó.
5. Product đích tạo phiên riêng. Cookie chỉ thuộc đúng địa chỉ đó, không đặt cho toàn bộ `.mrecom.vn`.
6. Product đích hỏi lại ERP ít nhất mỗi 5 phút khi đang dùng. Khóa tài khoản, nghỉ việc hoặc mất quyền thì phiên bị đóng.
7. Phiên ERP trên máy tính giữ 7 ngày ([ADR-0187](0187-computer-stays-signed-in-7-days.md)). Vì vậy, mỗi lần mở phiên mới ở Tài sản, ERP chỉ cấp mã khi mật khẩu vừa được nhập trong 10 phút; quá thời gian này thì phải **nhập lại mật khẩu ERP**. Giới hạn không thao tác hiện có của Tài sản giữ nguyên, và hết giới hạn cũng mở phiên mới theo luật này.
8. Đang "Xem như" người khác ở ERP thì không được mở Trello hoặc Tài sản.

### 4. Tài khoản cũ

- Tài khoản cũ được ghép theo danh sách có người duyệt, ghi mã nhân sự ERP hoặc UUID. Dòng ghi mã được gắn UUID ở lần đăng nhập ERP đầu tiên, dùng đúng một lần; từ đó chỉ nhận theo UUID. Không tự ghép ai ngoài danh sách theo tên, email hay mã. Team ERP nối theo cùng cách.
- Người đã duyệt theo mã mà chưa đăng nhập ERP lần nào thì `erp_sync` chưa khóa được tài khoản cũ; xử lý hết nhóm này trước khi tắt đăng nhập cũ.
- Tài khoản cũ sau khi ghép giữ nguyên dữ liệu và lịch sử. Tài khoản dùng chung không được ghép.
- Người chưa có tài khoản được tạo tự động khi vào lần đầu, không có mật khẩu riêng. Việc này chỉ bật (`auto_create`) sau khi đã ghép xong tài khoản cũ. Nếu mã nhân sự trùng một tài khoản chưa ghép thì từ chối, không tự nhận là cùng một người.
- Lệnh `erp_sync` chạy định kỳ: cập nhật quyền và khóa tài khoản ERP không còn cho vào sản phẩm nào. Không hỏi được ERP thì giữ nguyên; quá nửa số tài khoản mất quyền cùng lúc thì dừng để người kiểm tra.
- Sau khi tắt đăng nhập cũ, thông tin đăng nhập cũ được xóa theo runbook có duyệt.

### 5. Khi ERP lỗi và thời gian chuyển

- ERP không trả lời thì phiên Tài sản đóng khi quá 5 phút không kiểm được; phiên Trello dùng tiếp tối đa 30 phút (OD-02).
- Đường vào khẩn cấp của Tài sản là một tài khoản do CEO giữ, có nhật ký và được thử định kỳ (OD-03).
- Đăng nhập cũ được giữ 2 tuần sau khi mọi người đã vào được bằng ERP, rồi mới tắt.
- Người đang dùng Trello mà chưa có tài khoản ERP được cấp tài khoản trước khi tắt đăng nhập cũ.

## Remaining open questions

Không có.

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
- **Ghép nhầm tài khoản:** không đổi hoặc dùng lại mã nhân sự trong lúc chuyển; duyệt danh sách trước, mỗi UUID chỉ gắn một tài khoản, có nhật ký và gỡ được.
- **ERP cấp nhầm hoặc bị chiếm quyền:** toàn quyền ở Tài sản đi theo ERP, nên lỗi quyền Admin/CEO ở ERP mở cả Kho bí mật. Giảm bằng nhập lại mật khẩu, nhật ký mỗi lần đổi quyền và hạn chế người được cấp Admin hệ thống.
- **Nối nhầm Team:** duyệt danh sách nối Team, xem trước bằng `erp_sync` trước khi ghi.
- **Mất kết nối MKT Login:** giữ đường dẫn máy ở địa chỉ cũ và theo dõi trước khi tắt.

## Security and authorization impact

- ERP quyết định danh tính, quyền vào product, vai trò và Team; product đích áp các quyền đó, kiểm từng thao tác và bản ghi ở server.
- Mã dùng lại, hết hạn, sai địa chỉ nhận, sai `state` hoặc sai chữ ký đều bị từ chối.
- Ghi nhật ký đăng nhập, từ chối, ghép/gỡ tài khoản và dùng đường khẩn cấp. Không ghi mã, khóa hoặc mật khẩu.

## Data and contract impact

- MRERP sở hữu Employee UUID. Product đích lưu UUID, liên kết tới tài khoản của mình và bản vai trò/Team ERP gửi gần nhất.
- Hợp đồng gồm ba thao tác: xin mã, đổi mã, kiểm lại trạng thái; có số phiên bản.
- Không chép database, mật khẩu hoặc nội dung Kho bí mật giữa các product.

## Rollout and rollback

1. Thêm thanh sản phẩm và giao diện vào Trello, Tài sản trên bản dev; chưa đổi đăng nhập.
2. Làm hợp đồng đăng nhập ở hai kho, mặc định tắt (`MRERP_SSO_CONFIG` ở ERP, `ZUZU_ERP_SSO_CONFIG` ở Trello và Tài sản để trống); ghép tài khoản bằng lệnh `erp_link` và nối Team bằng `erp_team` từ danh sách đã duyệt, trước hết với tài khoản thử.
3. Mở cho một nhóm nhỏ, giữ đăng nhập cũ song song.
4. Duyệt danh sách ghép toàn bộ, bật hai địa chỉ mới và chuyển hướng trang người dùng.
5. Thử đường khẩn cấp và quay lui, sau đó mới tắt đăng nhập cũ.

Mỗi lần lên production cần chủ sản phẩm đồng ý riêng. Quay lui bằng cách tắt đăng nhập ERP ở product đích, bật lại form cũ và trả liên kết về địa chỉ cũ; UUID đã ghép được giữ lại. Từ khi thông tin đăng nhập cũ bị xóa, quay lui về form cũ cần đặt lại mật khẩu.

## Validation

- Tài sản: CEO, Leader và Admin hệ thống vào được; Staff, Test, Tech không phải Admin và người được cấp quyền riêng sai quy định bị từ chối, kể cả khi gõ thẳng địa chỉ.
- CEO và Admin hệ thống có toàn quyền; hạ cấp ở ERP thì mất toàn quyền ở lần kiểm kế tiếp.
- Đổi Team ở ERP thì đổi workspace và Team ở Tài sản; quyền cấp tay ngoài Team còn nguyên.
- Người mới được tạo tài khoản đúng một lần; mã trùng tài khoản chưa ghép thì bị từ chối.
- Trello: CEO, Leader, Test và người được cấp quyền vào được; người khác bị từ chối; ngoài bảng thì không đọc được bảng.
- Khóa tài khoản, nghỉ việc và thu hồi quyền đóng phiên trong tối đa 5 phút.
- Mã dùng lại, mã hết hạn, sai địa chỉ nhận, sai `state` và "Xem như" bị từ chối.
- Mở phiên Tài sản khi mật khẩu ERP nhập đã quá 10 phút thì phải nhập lại, kể cả sau khi hết giới hạn không thao tác.
- Máy MKT Login chưa cập nhật vẫn kết nối được.
- Quay lui được thử trên bản dev trước khi lên production.

## Documentation updates

Đã cập nhật tài liệu Identity, ma trận quyền People, tài liệu tích hợp và open decisions. Runbook ghép tài khoản, quay lui và đường khẩn cấp phải có trước khi bật trên production. Kho ASSETCONTROL cập nhật tài liệu của mình trong thay đổi riêng.

## Approval record

- Người chấp nhận: `Chủ sản phẩm`
- Ngày chấp nhận: `2026-12-26`
- Bằng chứng/xác nhận: `Người đề xuất chuyển lời trong phiên làm việc ngày 26/12/2026: "sếp duyệt hết rồi, chuyển đề xuất sang đã duyệt đi"`
- Bổ sung cùng ngày, sau lần duyệt trên: `Nhân sự và quyền theo ERP, tự tạo tài khoản, giữ dữ liệu cũ. Người đề xuất xác nhận trong phiên làm việc: "quyền hay nhân sự đều theo https://mrecom.vn/ hết", "đồng ý, giữ dữ liệu cũ và sửa code trên dev đi", "đồng ý, ghép bằng mã nhân sự và mã Team đi"`
