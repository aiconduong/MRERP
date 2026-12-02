# ADR-0093: Yêu cầu chính thức và luồng phê duyệt trên ERP

- Status: `Accepted`
- Date: `2026-11-19`
- Deciders: Người dùng mô tả luồng ngày 18–19/11/2026, kèm mẫu form "REQUEST OFFICIAL", trả lời các câu hỏi chốt, duyệt mockup và yêu cầu "làm thành 1 tính năng trong menu của ERP" (19/11/2026).
- Related source of truth: [Yêu cầu Approval](../product/approval-requirements.md), [Contract Approval](../architecture/approval-contract.md), [Nghiệm thu](../testing/approval-acceptance.md), [Identity và authorization](../architecture/identity-and-authorization.md), [Glossary](../glossary.md)
- Related open decision: OD-30 (kênh WhatsApp), OD-32 (đọc kho tài nguyên Team từ ASSETCONTROL). OD-31 đã đóng ngày 19/11/2026.
- Supersedes: `Không có`
- Superseded by: một phần [ADR-0100](0100-purchase-approval-and-payment-flow.md) (hai loại tiền thay bằng Duyệt chủ trương và Đề nghị thanh toán)
- Status rationale: Người dùng đã duyệt mockup và yêu cầu làm thành tính năng; giờ làm việc đã chốt (đóng OD-31). WhatsApp (OD-30) và kho ASSETCONTROL (OD-32) để giai đoạn sau, không chặn bản đầu.

## Context

Nhân sự đang gửi đề nghị chi tiền, phê duyệt thanh toán, trình ký… ngoài hệ thống. Người dùng muốn đưa việc này vào ERP cho **tất cả Team** dùng. Luồng phải rất nhanh: chấp thuận xong trong 1 ngày, tức 8 tiếng làm việc.

### Nằm trong app nào

**Đã chốt: MRERP Core, module mới `approval_domain`.** Lý do:

| Ứng viên | Đánh giá |
|---|---|
| **MRERP Core** (chọn) | ERP là nguồn chuẩn của Employee, Team, Leader, tài khoản và trạng thái làm việc (AGENTS §5). ERP đã có sẵn những gì luồng cần: luồng duyệt nghỉ phép, thông báo, lưu tệp, lịch nghỉ, audit và phân quyền. Tất cả Team đều đã dùng ERP. |
| MRECRM | CRM sở hữu đơn hàng, sản phẩm và chi phí quảng cáo; vai trò Kế toán bên CRM dành cho số liệu bán hàng. Đặt luồng duyệt nội bộ ở đây thì CRM phải đọc nhân sự và Leader của ERP, sai ranh giới. |
| App riêng | Không cần: AGENTS §6 không chia service theo từng menu ở giai đoạn đầu. Thêm một nơi đăng nhập và một bản sao dữ liệu nhân sự. |
| ASSETCONTROL | Chỉ quản lý tài nguyên và Vault, và hiện chỉ CEO và Leader được vào. |

Về sau, nếu CRM cần biết một khoản chi đã được duyệt (ví dụ chi phí quảng cáo), CRM chỉ tham chiếu mã yêu cầu qua API, không đọc database ERP.

### Đã chốt (người dùng, 18–19/11/2026)

- **Ai dùng:** tất cả Team.
- **Ai tạo yêu cầu:** Nhân sự, Leader, Kế toán.
- **Form, thay đổi theo loại (bổ sung 19/11 chiều):**
  - Loại yêu cầu: Đề nghị chi tiền, Phê duyệt thanh toán, Trình ký, Khác.
  - **Đề nghị chi tiền:**
    - Chọn nhóm: Nhu yếu phẩm, Thiết bị, Tài nguyên.
    - Chọn Tài nguyên thì chọn thêm loại tài nguyên (Gmail, Via, ChatGPT, CapCut…) và nhập Số lượng.
    - Các ô còn lại: Số tiền, Ngày cần thanh toán, Mức độ, Nội dung, Bằng chứng.
  - **Phê duyệt thanh toán:** việc đã phải mua gấp rồi mới xin duyệt.
    - Chỉ cần nhóm (kèm loại và số lượng nếu là tài nguyên), Số tiền và bằng chứng đã chi.
    - Không có deadline, mức độ, tiêu đề hay mô tả.
  - **Trình ký / Khác:** Nội dung, Tệp, Ngày cần xử lý, Mức độ.
  - Mức độ: Quan trọng (đỏ, có chữ "Quan trọng"), Gần gấp (vàng), Bình thường (xanh).
  - **Deadline chỉ chọn ngày, không chọn giờ.**
  - Không có ô tiêu đề. Tiêu đề tự sinh, ví dụ "ChatGPT × 3".
  - Form ngắn, không có chữ thuyết minh.
- **Luồng, giống nhau cho mọi loại yêu cầu:**
  1. Người tạo điền form, chọn loại, đính kèm bằng chứng và gửi.
  2. **Lead xác nhận** (Leader Team của người tạo).
  3. **Thủ quỹ kiểm tra thông tin** và đồng ý xuất tiền.
  4. **CEO đồng ý** mua.
  5. **Kế toán trưởng duyệt cuối.**
- **Ai chọn người duyệt:**
  - Hai mắt xích đầu cố định: nhân sự tạo yêu cầu → Leader của Team đó.
  - Thủ quỹ, Trợ lý (Kế toán thanh toán) và Kế toán trưởng do **CEO và Admin** chọn và đổi.
  - **Admin** là tài khoản superuser của ERP (`is_superuser`). Nếu chưa có thì cấp superuser cho tài khoản **MRE0**.
- **Duyệt thay:**
  - **Trợ lý** duyệt thay được bước Thủ quỹ.
  - **CEO uỷ quyền trong ngày** cho người khác duyệt thay mình, mặc định là Thủ quỹ. Uỷ quyền hết hiệu lực lúc 23:59 cùng ngày; CEO thu hồi được bất cứ lúc nào.
  - Không ai duyệt liền hai bước của cùng một yêu cầu. Vì vậy khi Thủ quỹ đang nhận uỷ quyền của CEO, bước Thủ quỹ hôm đó do Trợ lý duyệt.
- **Danh tính:** mỗi người gắn chặt với tài khoản đăng nhập ERP. Mọi lần tạo, duyệt, đổi người duyệt, uỷ quyền và tải tệp đều ghi theo tài khoản đó; không có tài khoản dùng chung.
- **Quyết định ở mỗi bước (thay quy tắc cũ ngày 19/11 chiều):**
  - Chỉ hai nút **Đồng ý / Từ chối**; bỏ "Khác". Từ chối bắt buộc ghi lý do.
  - **Mỗi lần trình, mỗi người chỉ quyết 1 lần.** Đã bấm thì khoá, không đổi được.
  - **Từ chối không kết thúc yêu cầu.** Yêu cầu sang trạng thái "Bị từ chối · chờ bổ sung". Người tạo có hai lựa chọn:
    - bổ sung lý do hoặc tệp rồi **trình lại**: yêu cầu thành lần trình mới, quay về đúng người đã từ chối, các bước đã đồng ý giữ nguyên;
    - tự bấm **"Huỷ yêu cầu"**. Đây là cách duy nhất để đóng một yêu cầu bị từ chối.
  - Đường duyệt giữ lịch sử theo từng lần trình.
- **Hạn:**
  - Cả luồng xong trong 8 tiếng làm việc.
  - **Deadline thanh toán** người tạo nhập phải được theo dõi sát.
- **Thông báo (thay quy tắc "30 phút" cũ):**
  - Ngay khi gửi: **ERP và WhatsApp** báo cả luồng "yêu cầu mới + thời hạn duyệt".
  - Sau đó **cứ 2 tiếng** nhắc lại trên WhatsApp **cho người đang giữ yêu cầu**, tới khi xong.
  - Khi chuyển bước, người duyệt tiếp theo nhận tin ngay.
  - Kênh gửi WhatsApp: OD-30.
- **Phân quyền:** dùng phân quyền của ERP.
- **Lưu trữ:**
  - Tab "Lưu trữ" giữ tất cả yêu cầu, mỗi yêu cầu có đủ tệp bằng chứng bên trong.
  - Chọn thời gian bằng **lịch** theo ngày, tháng hoặc năm, không dùng cây thư mục.
  - **Chỉ Thủ quỹ, Kế toán (gồm Trợ lý/Kế toán thanh toán và Kế toán trưởng), CEO và Admin được xem.** Nhân sự và Leader không có tab này.
  - Kế toán xem theo tháng, chia theo loại yêu cầu (ví dụ tháng 11: 12 đề nghị chi tiền, 13 phê duyệt thanh toán).
- **Tài nguyên:**
  - Danh mục loại tài nguyên giữ trong ERP. CEO và Admin thêm, sửa hoặc tắt.
  - Đối chiếu với kho của Team trong ASSETCONTROL làm 2 giai đoạn:
    - Giai đoạn 1: ô "Kho của Team" ghi "chưa kết nối ASSETCONTROL".
    - Giai đoạn 2: ASSETCONTROL mở API chỉ đọc; ERP lấy định kỳ ảnh chụp số lượng theo Team và loại (OD-32).

### Đề xuất mục tiêu (cần duyệt qua mockup)

**Vị trí trong ERP (19/11)**
- "Yêu cầu" là một mục trong menu trái của ERP, cạnh Nhân sự, Nghỉ phép, Công việc. Trong trang, các phần là tab ngang:
  - **Cần tôi xử lý**: có số đếm;
  - **Yêu cầu**: một danh sách duy nhất.
    - Nhân sự và Kế toán chỉ thấy yêu cầu của mình, nên tab ghi "Yêu cầu của tôi" và không có bộ lọc.
    - Người thấy được yêu cầu của người khác (Leader, Thủ quỹ, Trợ lý, Kế toán trưởng, CEO, Admin) có bộ lọc "Tất cả / Do tôi tạo".
  - **Lưu trữ**: chỉ nhóm tài chính, CEO và Admin;
  - **Cài đặt**: chỉ CEO và Admin.
- Nút "Tạo yêu cầu" nằm ở đầu trang.

**Phân quyền trong ERP**
- Gói quyền hiện tại (Nhân sự, Leader, HR, CEO) giữ nguyên.
- Thêm **vị trí phê duyệt** gắn với tài khoản ERP: Thủ quỹ, Trợ lý (Kế toán thanh toán), Kế toán trưởng, và Kế toán được tạo yêu cầu.
- Màn "Người duyệt" chỉ CEO và Admin thấy:
  - Hai hàng đầu bị khoá: Nhân sự tạo, Leader của Team.
  - Các vị trí còn lại chọn được. Mỗi lần đổi ghi audit kèm tài khoản người đổi.
- Khối "Uỷ quyền hôm nay" chỉ CEO dùng được: chọn người, hiện người đang nhận uỷ quyền, có nút "Thu hồi". Người nhận được báo qua ERP và WhatsApp.

**Kiểm quyền ở máy chủ, không dựa vào giao diện**
- Bước Lead: Leader Team hiện tại của người tạo.
- Bước Thủ quỹ: Thủ quỹ hoặc Trợ lý. Khi Thủ quỹ đang nhận uỷ quyền CEO thì chỉ Trợ lý.
- Bước CEO: CEO hoặc người đang nhận uỷ quyền còn hiệu lực hôm nay.
- Bước cuối: Kế toán trưởng.
- Người đã duyệt một bước của yêu cầu thì không duyệt bước khác của yêu cầu đó.
- Mỗi người chỉ có một quyết định cho mỗi bước trong một lần trình; API từ chối quyết định thứ hai (409).
- Chỉ người tạo được trình lại hoặc huỷ yêu cầu của mình. Trình lại tạo lần trình mới ở đúng bước đã từ chối.
- API Lưu trữ và tải .zip chỉ mở cho Thủ quỹ, Kế toán, Kế toán trưởng, CEO và Admin; người khác nhận 403.
- Gọi API duyệt sai vị trí thì bị từ chối (403), kể cả khi tự gọi API.
- Đường duyệt ghi rõ "duyệt thay (Trợ lý)" hoặc "theo uỷ quyền của CEO ngày dd/mm".

**Trường hợp đặc biệt**
- Leader tự tạo yêu cầu: bước Lead ghi "bỏ qua vì người tạo là Leader".
- Kế toán không thuộc Team nào: bỏ bước Lead.
- Không ai duyệt yêu cầu do chính mình tạo.
- Một vị trí đang trống: chưa gửi được yêu cầu, ERP báo vị trí còn thiếu.
- Người duyệt nghỉ việc giữa chừng: bước chuyển sang người mới khi CEO hoặc Admin gán lại.

**Ai xem được**
- Người tạo, người duyệt của yêu cầu đó, CEO và Admin.
- Thủ quỹ, Trợ lý và Kế toán trưởng chỉ thấy yêu cầu đã tới hoặc đã qua bước của mình.

**Deadline thanh toán và hạn duyệt**
- Danh sách có cột "Ngày cần thanh toán" đếm theo ngày: "Hôm nay" (vàng), "Ngày mai", "Còn n ngày", "Quá n ngày" (đỏ). Phê duyệt thanh toán hiện "Đã chi trước".
- Tab "Cần tôi xử lý" xếp theo ngày cần thanh toán gần nhất, có băng "x yêu cầu cần thanh toán hôm nay hoặc đã quá ngày".
- Hạn duyệt 8 giờ đếm theo giờ làm việc, bỏ ngoài giờ, ngày nghỉ và ngày lễ. Khi bị từ chối và chờ người tạo bổ sung, đồng hồ tạm dừng.
- Không bao giờ tự duyệt thay.

**Thông báo**
- Mỗi yêu cầu có khối "Lịch thông báo": đã gửi gì, cho ai, lúc nào, và lần nhắc tới.
- Nhắc 2 tiếng tính theo giờ làm việc, dừng khi yêu cầu xong, bị huỷ hoặc đang chờ người tạo bổ sung.
- Tin WhatsApp chỉ có mã, loại, tiêu đề, người tạo và deadline; không gửi tệp. Người nhận mở ERP để xem.
- Tác vụ định kỳ gửi nhắc phải chống gửi trùng (khoá theo yêu cầu, bước và mốc giờ). WhatsApp lỗi thì ERP vẫn chạy và ghi lại lần gửi lỗi.

**Tệp**
- Ít nhất một tệp bằng chứng; tối đa 5 tệp, mỗi tệp 20 MB.
- Định dạng cho phép theo danh sách của Tài liệu.
- Chỉ người xem được yêu cầu mới tải được tệp; mỗi lần tải ghi nhật ký.

**Nhật ký:** mọi lần gửi, duyệt, trả về, sửa, đổi người duyệt và uỷ quyền đều được ghi lại, không sửa hay xóa được. Bản đã sửa giữ lại bản trước.

**Lưu trữ**
- Đầu trang là dải tổng hợp theo kỳ đang chọn: mỗi loại yêu cầu một ô gồm số yêu cầu và tổng tiền. Bấm một ô thì lọc theo loại đó.
- Dưới dải là dòng chia theo nhóm (Nhu yếu phẩm, Thiết bị, Tài nguyên: số yêu cầu và tổng tiền) và số lượng theo loại tài nguyên.
- Lịch tháng có 3 chế độ **Ngày / Tháng / Năm**:
  - Mỗi ngày có yêu cầu hiện số yêu cầu và chấm màu: xanh là đã chốt, vàng là có yêu cầu đang xử lý, đỏ là có yêu cầu bị từ chối.
  - Chế độ Năm hiện 12 tháng kèm số yêu cầu.
  - Có nút đổi tháng/năm và nút "Hôm nay".
  - Ngày lấy theo ngày tạo yêu cầu.
- Lọc theo trạng thái và loại. Tìm theo mã, tiêu đề, người tạo hoặc tên tệp.
- Bấm một yêu cầu trong Lưu trữ thì mở **popup chi tiết** (bổ sung 19/11):
  - Những gì nhân sự đã điền: người tạo, giờ gửi, loại và nhóm, tài nguyên và số lượng, ngày cần, mức độ, số tiền.
  - Nội dung, cùng các lần bổ sung khi trình lại.
  - Ảnh bằng chứng dạng lưới; bấm vào ảnh thì phóng to.
  - Đường duyệt theo từng lần trình, và nút tải bằng chứng.
  - Đóng bằng nút ×, phím Esc hoặc bấm ra ngoài.
  - Ảnh xem trước phải do máy chủ cấp qua cùng kiểm quyền với tải tệp, không dùng đường dẫn công khai.
- Nút "Tải bằng chứng của kỳ này (.zip)" gói tệp của các yêu cầu đang hiện. File zip được tạo ở máy chủ, chỉ gồm yêu cầu người tải được xem; mỗi lần tải ghi nhật ký.
- Chỉ nhóm tài chính (Thủ quỹ, Kế toán, Kế toán trưởng) cùng CEO và Admin vào được; trong nhóm này, Lưu trữ thấy mọi yêu cầu của công ty.
- Không xoá yêu cầu hay tệp khỏi Lưu trữ. Nơi lưu tệp lâu dài theo OD-14; trước mắt giữ không thời hạn trên đĩa của ERP.

### Chưa quyết định

- **OD-30:** kênh WhatsApp. WhatsApp nay là **bắt buộc** khi gửi và khi nhắc, nhưng chưa có kênh: chưa chọn WhatsApp Business API hay nhà cung cấp trung gian, chưa có số gửi, mẫu tin Meta duyệt, mức chi phí, nơi lưu số điện thoại. Chưa có kênh thì chỉ gửi được thông báo ERP.
- **OD-31:** lịch giờ làm việc dùng để tính hạn 8 tiếng và mốc nhắc 2 tiếng.
- **OD-32:** contract đọc kho tài nguyên theo Team từ ASSETCONTROL (giai đoạn 2 của đối chiếu kho).

## Decision drivers

- Nhanh: người duyệt thấy ngay việc của mình và được nhắc đúng lúc.
- Đúng người: kiểm quyền ở máy chủ theo vị trí do CEO gán.
- Không mất dấu: ý kiến và lịch sử không sửa được.
- Hệ thống vẫn chạy khi WhatsApp lỗi: thông báo ERP là kênh chính.

## Options considered

1. **Luồng cố định trong ERP, vị trí do CEO gán (đề xuất).** Khớp mô tả của người dùng, dùng lại hạ tầng ERP.
2. Trình thiết kế luồng tự do, kéo thả các bước. Quá nặng so với nhu cầu hiện tại.
3. Đặt trong CRM hoặc một app riêng. Bị loại theo bảng ở trên.

## Decision

**Accepted 19/11/2026.** Đã hiện thực trong `approval_domain` của MRERP Core, mục "Yêu cầu" trên menu ERP, theo các mục "Đã chốt" và "Đề xuất mục tiêu" ở trên.

- **Giờ làm việc (đóng OD-31):** thứ 2 đến thứ 7, 08:00–12:00 và 13:30–17:30; bỏ ngày lễ trong lịch nghỉ của ERP. Dùng để tính hạn 8 giờ và mốc nhắc 2 giờ.
- **WhatsApp:** bản đầu chỉ gửi thông báo ERP. Hook gửi WhatsApp đã có sẵn và đang tắt, chờ OD-30.
- **Kho ASSETCONTROL:** giai đoạn 1 (danh mục loại tài nguyên trong ERP; ô kho ghi "chưa kết nối"). Giai đoạn 2 chờ OD-32.
- **Admin** là superuser ERP. Trên VPS, MRE0 đã là superuser (kiểm tra 19/11/2026).
- **Tệp:** 20 MB mỗi tệp, tối đa 5 tệp mỗi lần trình, dùng bộ kiểm định dạng chung của ERP.
- **Bổ sung 19/11/2026 chiều (người dùng chốt):**
  - Thủ quỹ: tối đa **2 người**.
  - "Trợ lý · Kế toán thanh toán" đổi thành **Kế toán thanh toán**, vẫn duyệt thay Thủ quỹ. Người được chọn phải có chức danh **"Kế toán"** trong hồ sơ ERP; Kế toán trưởng cũng vậy.
  - Dòng "Kế toán" đổi thành **Trợ lý**: luôn duyệt được bước CEO, không cần uỷ quyền. Đường duyệt ghi rõ tên, mã và "Trợ lý duyệt thay CEO".
  - **Ai cũng tạo được yêu cầu**, kể cả CEO và Admin. Yêu cầu của CEO hoặc Admin bỏ cả bước Leader lẫn bước CEO; người không có Team thì bỏ bước Leader.
  - Lưu trữ mở cho Thủ quỹ, Kế toán thanh toán, Kế toán trưởng, CEO và Admin. Trợ lý không xem Lưu trữ, nhưng xem được các yêu cầu đã tới bước CEO.
  - Migration `approval_domain` 0003 giữ người đã gán: vị trí `assistant` cũ đổi thành `payment_accountant`; vị trí "Kế toán" cũ (chỉ để xem Lưu trữ) được bỏ.
- **Bổ sung 19/11/2026 tối (người dùng chốt):** người giữ hai vị trí (ví dụ Kế toán thanh toán kiêm Trợ lý) được duyệt cả hai bước của cùng một yêu cầu; bỏ luật "không ai duyệt hai bước". Test `RoleMatrixTests` đi trọn luồng với nhiều cách gán vị trí và kiểm mỗi người ở mỗi bước: thấy trong "Cần tôi xử lý", mở được, duyệt được, hoặc không thấy nếu không có quyền.
- **Bổ sung 20/11/2026 (người dùng chốt):** Admin có quyền xoá một yêu cầu, bắt buộc ghi lý do. Xoá vĩnh viễn yêu cầu, đường duyệt, tệp bằng chứng và thông báo; chỉ giữ một dòng audit. Không có migration.
- Source of truth chi tiết: [yêu cầu](../product/approval-requirements.md), [contract và quyền](../architecture/approval-contract.md), [nghiệm thu](../testing/approval-acceptance.md).

## Consequences

- Thêm loại thông báo "Yêu cầu" trong ERP và menu "Yêu cầu" cho mọi Team.
- Cần một tác vụ định kỳ (khoảng mỗi phút) để gửi nhắc 2 tiếng và cảnh báo deadline. Tác vụ này không chặn request của người dùng.
- Thủ quỹ, Kế toán thanh toán và Kế toán trưởng cần có tài khoản ERP trước khi bật luồng.
- **Rollback:** tắt menu và API của module. Dữ liệu giữ nguyên để tra cứu.
