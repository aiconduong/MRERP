# Yêu cầu chính thức (Approval) — yêu cầu nghiệp vụ

- Trạng thái: **Đã chốt** theo [ADR-0093](../decisions/0093-official-request-approval.md) (Accepted 19/11/2026) và [ADR-0100](../decisions/0100-purchase-approval-and-payment-flow.md) (Accepted 20/11/2026: Duyệt chủ trương và Đề nghị thanh toán).
- Product sở hữu: MRERP Core, module `approval_domain`, mục "Yêu cầu" trong menu ERP.
- Contract và quyền: [approval-contract.md](../architecture/approval-contract.md). Nghiệm thu: [approval-acceptance.md](../testing/approval-acceptance.md).

## 1. Mục đích

Mọi Team gửi đề nghị chi tiền, phê duyệt thanh toán, trình ký và yêu cầu khác trong ERP. Mỗi yêu cầu đi qua một đường duyệt rõ ràng, có bằng chứng, được nhắc hạn và được lưu trữ cho nhóm tài chính.

## 2. Ai làm gì

| Vai | Làm được |
|---|---|
| Bất kỳ ai đăng nhập ERP, kể cả CEO và Admin | Tạo yêu cầu; trình lại hoặc huỷ yêu cầu của mình |
| Leader của Team người tạo | Xác nhận bước 1 (cố định, không đổi được) |
| Thủ quỹ (tối đa 2 người) | Kiểm tra bước 2, đồng ý xuất tiền |
| Kế toán thanh toán (phải có chức danh "Kế toán") | Duyệt thay bước Thủ quỹ |
| CEO | Đồng ý bước 3; uỷ quyền trong ngày cho người khác duyệt thay |
| Trợ lý | Duyệt thay được bước CEO ở Trình ký, Khác, Duyệt chủ trương. Ở Đề nghị thanh toán có bước riêng trước CEO (ADR-0104) |
| Kế toán trưởng (phải có chức danh "Kế toán") | Duyệt cuối bước 4 |
| CEO và Admin (superuser ERP) | Chọn Thủ quỹ, Kế toán thanh toán, Kế toán trưởng, Trợ lý; sửa danh mục loại tài nguyên |
| Thủ quỹ, Kế toán thanh toán, Kế toán trưởng, CEO, Admin | Xem Lưu trữ |

Mỗi người gắn với một tài khoản đăng nhập ERP. Mọi thao tác được ghi theo tài khoản đó.

## 3. Form theo loại

| Loại | Trường |
|---|---|
| Đề nghị chi tiền | Nhóm (Nhu yếu phẩm, Thiết bị, Tài nguyên). Nếu là Tài nguyên: loại tài nguyên và số lượng. Số tiền, ngày cần thanh toán, mức độ, nội dung, bằng chứng |
| Phê duyệt thanh toán (đã mua) | Nhóm (kèm loại và số lượng nếu là tài nguyên), số tiền, hoá đơn hoặc chứng từ, ghi chú tuỳ chọn. Không có ngày cần, mức độ hay mô tả |
| Trình ký, Khác | Nội dung, tệp, ngày cần xử lý, mức độ |

Ghi chú:
- Mức độ: Quan trọng (đỏ), Gần gấp (vàng), Bình thường (xanh).
- Deadline chỉ chọn ngày, không chọn giờ.
- Tiêu đề tự sinh, ví dụ "ChatGPT × 3".
- Bằng chứng: ít nhất 1 tệp, tối đa 5 tệp mỗi lần trình, mỗi tệp tối đa 20 MB.
- Loại tệp: nhận mọi loại tệp, kể cả tệp rỗng (người dùng chốt 01/12/2026). Tệp không kiểm được nội dung (loại lạ, nội dung không khớp đuôi) chỉ cho tải về, không xem trước trên trình duyệt.
- Kho của Team trong ASSETCONTROL: giai đoạn 1 hiện "chưa kết nối"; giai đoạn 2 chờ OD-32.

## 4. Luồng

1. Người tạo gửi yêu cầu. ERP báo cả luồng: "yêu cầu mới" kèm ngày cần.
2. **Leader xác nhận.** Bỏ qua khi người tạo là Leader của Team đó, không thuộc Team nào, hoặc là CEO/Admin.
3. **Thủ quỹ kiểm tra** (một trong hai Thủ quỹ), hoặc Kế toán thanh toán duyệt thay.
4. **CEO đồng ý**, hoặc Trợ lý, hoặc người đang nhận uỷ quyền của CEO trong ngày. Bỏ qua khi người tạo là CEO/Admin.
5. **Kế toán trưởng duyệt cuối.**

Luật chung:
- Mỗi bước chỉ có hai lựa chọn: **Đồng ý** hoặc **Từ chối**. Từ chối bắt buộc ghi lý do.
- Mỗi người chỉ quyết **một lần** cho mỗi lần trình; đã quyết thì không đổi được.
- **Từ chối không kết thúc yêu cầu.** Người tạo có hai cách xử lý:
  - bổ sung rồi trình lại: tạo lần trình mới, yêu cầu về đúng người đã từ chối, các bước đã đồng ý giữ nguyên;
  - tự bấm "Huỷ yêu cầu".
- Không ai duyệt yêu cầu do chính mình tạo. Khi một Thủ quỹ đang nhận uỷ quyền của CEO, bước Thủ quỹ hôm đó do Thủ quỹ còn lại hoặc Kế toán thanh toán duyệt.
- **Cập nhật 19/11/2026 (người dùng chốt):** người giữ hai vị trí, ví dụ vừa là Kế toán thanh toán vừa là Trợ lý, được duyệt cả hai bước của cùng một yêu cầu. Đường duyệt ghi rõ tên và vai ở từng bước. Luật cũ "không ai duyệt hai bước" bị bỏ.
- Nếu người tạo là người duy nhất giữ vị trí của một bước, bước đó được ghi "bỏ qua".
- Khi một vị trí cần cho luồng đang trống, người tạo không gửi được và ERP báo rõ vị trí còn thiếu.

## 5. Hạn và nhắc

- **Giờ làm việc (đã chốt 19/11/2026):** thứ 2 đến thứ 7, 08:00–12:00 và 13:30–17:30; bỏ ngày lễ trong lịch nghỉ của ERP.
- **Hạn duyệt:** cả luồng xong trong 8 giờ làm việc. Thời gian chờ người tạo bổ sung không tính.
- **Nhắc:** cứ mỗi 2 giờ làm việc, nhắc người đang giữ bước. Quá 8 giờ làm việc thì báo CEO một lần. Tới ngày cần mà chưa xong thì báo người đang giữ.
- **Kênh:** chuông thông báo ERP. WhatsApp bắt buộc theo yêu cầu, nhưng kênh gửi còn chờ OD-30; mã đã có chỗ gắn và đang tắt.

## 6. Lưu trữ

- Lịch có ba chế độ Ngày / Tháng / Năm. Mỗi ô ngày hiện số yêu cầu và chấm trạng thái.
- Dải tổng hợp theo loại yêu cầu (số yêu cầu và tổng tiền); bấm vào để lọc. Kèm tổng theo nhóm và số lượng theo loại tài nguyên.
- Tìm theo mã, nội dung, người tạo hoặc tên tệp; lọc theo trạng thái.
- Bấm một yêu cầu thì mở popup gồm: những gì nhân sự đã điền, nội dung và các lần bổ sung, ảnh bằng chứng (bấm để phóng to), đường duyệt.
- Có nút tải .zip bằng chứng của kỳ đang xem.
- Chỉ Admin (superuser ERP) xoá được yêu cầu, và phải ghi lý do (người dùng chốt 20/11/2026). Xoá là xoá vĩnh viễn: yêu cầu, đường duyệt, bản ghi tệp, tệp bằng chứng trên ổ đĩa và thông báo ERP của yêu cầu. Chỉ còn một dòng nhật ký hệ thống ghi mã, người tạo, số tệp, lý do và người xoá.

## 7. Duyệt chủ trương và Đề nghị thanh toán (ADR-0100, 20/11/2026)

Hai loại này thay "Đề nghị chi tiền" và "Phê duyệt thanh toán". Hai loại cũ không tạo mới được; yêu cầu cũ vẫn xem được và chạy tiếp theo luồng ở mục 4. Trình ký và Khác giữ luồng ở mục 4.

**Duyệt chủ trương** quyết định có được mua hay không. Không duyệt chủ trương thì không được mua, và không mua thì không thanh toán.

| Bước | Ai làm | Việc |
|---|---|---|
| 1 | Leader của Team người tạo | Nhận xét. Muốn đổi loại hàng thì ghi vào nhận xét |
| 2 | Người mua của nhóm hàng (Cài đặt) | Gửi 1–3 báo giá, mỗi báo giá có thể kèm tệp |
| 3 | Leader của Team người tạo | Xác nhận một báo giá. Số tiền của chủ trương lấy theo báo giá này |
| 4 | Trưởng bộ phận mua | Xác nhận |
| 5 | CEO (hoặc Trợ lý, người nhận uỷ quyền) | Duyệt, hoặc Không duyệt (bắt buộc lý do, yêu cầu đóng lại) |
| 6 | Kế toán thanh toán | Xác nhận đã nhận để chuẩn bị nguồn tiền |

Form: nhóm hàng, ngày cần hàng, mức độ, nội dung, tệp tham khảo tuỳ chọn. Luồng này không có bước trả về.

**Đề nghị thanh toán** bắt buộc có hoá đơn hoặc chứng từ. Từ [ADR-0117](../decisions/0117-payment-without-purchase.md) (28/11), chủ trương **không bắt buộc**. Nếu người tạo chọn một chủ trương thì đó phải là chủ trương đã duyệt của chính họ; mỗi chủ trương chỉ thanh toán một lần, và số tiền không vượt số đã duyệt.

Từ [ADR-0120](../decisions/0120-payment-pick-handlers-per-position.md) (01/12), form Đề nghị thanh toán có khối "Người xử lý" xếp như Cài đặt.

- Mỗi vị trí điền sẵn người trong Cài đặt; người tạo đổi được người cho riêng yêu cầu đó.
- Trợ lý chọn tối đa 5 người, Thủ quỹ tối đa 2.
- Leader của người tạo và CEO cố định.
- Ô trống ở bước không bỏ qua được thì phải chọn mới gửi được.

| Bước | Ai làm | Việc |
|---|---|---|
| 1 | Leader bộ phận | Đồng ý, hoặc Yêu cầu bổ sung |
| 2 | Trưởng bộ phận mua | Xác nhận (ADR-0104) |
| 3 | Kế toán thanh toán | Kiểm chứng từ: Đồng ý, hoặc Yêu cầu bổ sung |
| 4 | Kế toán tổng hợp | Đồng ý |
| 5 | Kế toán trưởng | Đồng ý |
| 6 | Trợ lý | Kiểm tra (ADR-0104). Ở Đề nghị thanh toán, Trợ lý không duyệt thay CEO |
| 7 | CEO (hoặc người nhận uỷ quyền) | Duyệt |
| 8 | Thủ quỹ | Chi tiền, ghi số phiếu chi. Chỉ chi khi CEO đã duyệt |
| 9 | Kế toán trưởng | Đối chiếu hoá đơn, phiếu chi có chữ ký, hạch toán, rồi khoá hoàn tất |

- Chỉ Leader và Kế toán thanh toán được yêu cầu bổ sung. Trình lại thì về đúng người đã trả về.
- Đã chi mà chưa khoá: việc nằm trong "Cần tôi xử lý" của Kế toán trưởng, kèm cảnh báo đỏ. Việc này tính là chưa xử lý.

**Người tạo đặc biệt:**
- Leader, người không thuộc Team, CEO và Admin bỏ bước Leader. Ở bước xác nhận báo giá, chính người tạo chọn báo giá.
- CEO và Admin bỏ bước CEO.
- Không có người khác người tạo cho bước Bộ phận mua, Thủ quỹ chi hoặc Kế toán trưởng khoá thì không gửi được. Thủ quỹ tự đề xuất khi chỉ có một Thủ quỹ: **chưa quyết định**, để sau.

**Cài đặt (CEO, Admin):** thêm Kế toán tổng hợp (một người, chức danh "Kế toán"), Trưởng bộ phận mua (một người), và nhóm hàng kèm người mua. Nhóm chưa có người mua thì không gửi chủ trương được. Kế toán tổng hợp xem được Lưu trữ.

Hạn 8 giờ làm việc, nhắc mỗi 2 giờ và thông báo ở mục 5 áp cho mọi bước của hai luồng này.

## 8. Ngoài phạm vi bản đầu

- Gửi WhatsApp thật (OD-30).
- Đọc kho tài nguyên từ ASSETCONTROL (OD-32).
- Object storage cho tệp (OD-14).
- Ngân sách và hạn mức chi.

## Cập nhật ADR-0205 (24/12/2026): Loại yêu cầu mới và hạn mức

- Loại tạo mới có tiền: Nguyên liệu, Thiết bị, Đồ dùng hành chính (chỉ HCNS và Sếp duyệt tạo), Khoản khác. Loại không có tiền: Ký văn bản, Đề xuất chủ trương, Khác. Yêu cầu cũ đang dở chạy tiếp luồng cũ; chủ trương cũ đã duyệt vẫn tạo được Đề nghị thanh toán gắn chủ trương.
- Đường duyệt:
  - Nguyên liệu: Leader → Sếp duyệt → người giữ quỹ chuyển khoản.
  - Thiết bị: HCNS kiểm tra → Sếp duyệt → HCNS mua.
  - Đồ dùng hành chính: Sếp duyệt → người giữ quỹ mua.
  - Khoản khác: Leader → HCNS kiểm tra → Sếp duyệt → người giữ quỹ chuyển khoản.
- Không quá mốc thì không qua Sếp duyệt: nhân sự 500.000; Leader, CEO và Admin 1.000.000; HCNS 500.000 với Đồ dùng hành chính và 0 với loại khác; nhân sự ở Team không có Leader là 0 với Nguyên liệu và Khoản khác.
- Leader tạo thì bỏ bước Leader. HCNS tạo thì bỏ bước Leader và HCNS kiểm tra. Sếp duyệt tạo thì chỉ còn bước chi. Bước chi và up bill không bao giờ bị bỏ.
- Đã chi: bắt buộc bill mua, ghi ngày đã chi (không ở tương lai), người chi trả lại tiền ở bước cuối. Chưa chi: không bắt buộc tệp.
- Trình ký: người tạo chọn CEO hoặc Sếp duyệt, chỉ người đó duyệt; không chọn được chính mình.
- Loại mới không chọn người xử lý thay, trả về được ở mọi bước, từ chối hẳn được ở bước Leader, HCNS kiểm tra, Sếp duyệt và CEO, không bắt buộc mức độ.

## Cập nhật ADR-0206 (24/12/2026): Trừ quỹ và Đề nghị tạm ứng

- Đề nghị tạm ứng: Sếp duyệt quyết ở mọi số tiền; Sếp duyệt không tự tạo được.
- Yêu cầu nối với sổ thu chi quỹ: khi chi, quỹ của đơn bị trừ đúng số thực chi (quỹ nào theo ADR-0203 bên dưới); Sếp duyệt chọn quỹ cấp khi duyệt tạm ứng thì tiền chuyển sang quỹ của người xin. Ghi sổ trong cùng giao dịch với quyết định.

## Cập nhật ADR-0203 và ADR-0204 (24/12/2026): Mỗi loại một quỹ và tự tạm ứng

- Nguyên liệu trừ quỹ nguyên liệu, Đồ dùng hành chính trừ quỹ hành chính, Thiết bị trừ quỹ gốc. Khoản khác do HCNS chọn quỹ, không được chọn quỹ gốc. Sếp duyệt tự tạo đơn mua thì chọn mọi quỹ.
- Người đang giữ quỹ của đơn là người chi và up bill. Riêng Thiết bị thì HCNS mua, trừ khi Sếp duyệt tạo đơn.
- Chưa có quỹ dùng được cho một loại thì không tạo được loại đó.
- Đơn tới bước chi mà quỹ thiếu tiền thì app tự tạo Đề nghị tạm ứng đúng số thiếu, gửi thẳng Sếp duyệt. Sếp duyệt đồng ý thì tiền vào quỹ và người chi được báo để chi tiếp; từ chối thì đơn vẫn chờ và người chi xin lại được.
- Đơn chờ bị trả về, huỷ hoặc xoá thì tạm ứng tự tạo đóng theo. Quỹ gốc được âm nên không cần tạm ứng.

## Cập nhật ADR-0207 (25/12/2026): Người nhận, Team thụ hưởng và VAT

- Bốn loại mua bắt buộc có người nhận món đồ (được là chính người tạo), Team thụ hưởng hoặc Toàn công ty, và có VAT hay không. Loại khác không có ba mục này.
- Trả về rồi trình lại thì ba mục giữ nguyên. Chỉ nhập VND.

## Cập nhật ADR-0208 (25/12/2026): Bill lệch và bill trùng

- Số thực chi khác số duyệt, cao hơn hoặc thấp hơn, thì người chi ghi lý do và đơn chờ Sếp duyệt. Luật này thay luật "số thực chi không vượt số duyệt".
- Sếp duyệt đồng ý thì quỹ bị trừ đúng số thực chi và đơn hoàn tất; trả lại thì người chi chi lại, đơn không về người tạo. Quỹ con thiếu tiền thì phải chuyển tiền vào quỹ rồi mới đồng ý được.
- Trong lúc chờ thì không huỷ đơn, không xin tạm ứng, không chi lần hai. Sếp duyệt là người chi thì vẫn ghi lý do và hoàn tất luôn.
- Một tệp bill đã dùng ở yêu cầu khác thì không dùng lại được, trừ khi yêu cầu kia đã huỷ hoặc không được duyệt. Chỉ bắt đúng cùng một tệp; ảnh chụp lại và bill cũ trước luật này không bắt được.

## Cập nhật ADR-0209 (25/12/2026): Duyệt thay

- Mọi người duyệt của một bước đều nghỉ cả ngày hôm nay (đơn nghỉ đã duyệt), hoặc đơn đã chờ ở bước đó quá 24 giờ (giờ đồng hồ, tính cả ngày nghỉ và cuối tuần), thì có người duyệt thay: Sếp duyệt thay Leader, CEO thay Sếp duyệt, kể cả khi xử bill lệch.
- Người duyệt gốc vẫn quyết được, ai quyết trước thì xong. Người tạo không duyệt thay đơn của mình, người đã chi không duyệt thay bill lệch của mình.
- Không áp cho Đề nghị tạm ứng và các bước khác.

## Cập nhật ADR-0210 (25/12/2026): Khoản chi định kỳ

- Nguyên liệu và Khoản khác chưa chi chọn được lặp lại hằng tháng hoặc hằng năm. Khoản chạy từ khi yêu cầu gốc đã chi xong.
- 5 ngày trước hạn mỗi kỳ, app tạo yêu cầu của kỳ thẳng ở bước chi và báo người chi, người tạo. Số tiền theo số thực chi của kỳ gần nhất; giá khác thì theo luật bill lệch.
- Người tạo, người đang giữ quỹ hoặc Sếp duyệt dừng được; dừng rồi không mở lại và không đụng yêu cầu đã tạo. Huỷ hoặc từ chối yêu cầu của một kỳ không dừng khoản.
- Người tạo nghỉ việc thì khoản tự dừng, báo Sếp duyệt. Quỹ không dùng được thì vẫn tạo yêu cầu, báo Sếp duyệt.

## Cập nhật ADR-0211 (25/12/2026): Tổng chi và Chi trong tuần

- Chỉ Sếp duyệt, CEO và Kế toán BackOffice thấy hai màn này.
- Tổng chi: chọn tháng, xem theo người tạo, loại hoặc Team thụ hưởng; có số đơn chi trước và số đơn bill lệch. Không tính tạm ứng.
- Chi trong tuần: thứ Hai đến Chủ nhật theo ngày chi, mặc định tuần trước, tải được Excel.
- Từ 08:00 thứ Hai app báo CEO và Kế toán BackOffice có danh sách tuần trước, một lần; tuần không chi gì thì không báo.
