# Yêu cầu chính thức (Approval) — yêu cầu nghiệp vụ

- Trạng thái: **Đã chốt** theo [ADR-0093](../decisions/0093-official-request-approval.md) (19/11/2026), [ADR-0205](../decisions/0205-request-kinds-and-limits.md) (24/12/2026) và [ADR 20261225-bo-quy-trinh-yeu-cau-cu](../decisions/20261225-bo-quy-trinh-yeu-cau-cu.md) (25/12/2026: bỏ hẳn quy trình cũ).
- Product sở hữu: MRERP Core, module `approval_domain`, mục "Yêu cầu" trong menu ERP.
- Contract và quyền: [approval-contract.md](../architecture/approval-contract.md). Nghiệm thu: [approval-acceptance.md](../testing/approval-acceptance.md).

## 1. Mục đích

Mọi Team gửi yêu cầu mua, tạm ứng, trình ký và đề xuất trong ERP. Mỗi yêu cầu đi qua một đường duyệt rõ ràng, có bằng chứng, được nhắc hạn và được lưu trữ.

## 2. Ai làm gì

| Vai | Làm được |
|---|---|
| Bất kỳ ai đăng nhập ERP, kể cả CEO và Admin | Tạo yêu cầu; trình lại hoặc huỷ yêu cầu của mình |
| Leader của Team người tạo | Duyệt bước Leader của Nguyên liệu và Khoản khác |
| HCNS mua hàng | Kiểm tra Thiết bị và Khoản khác; mua Thiết bị |
| Sếp duyệt | Duyệt đơn mua vượt mốc, tạm ứng và bill lệch; duyệt đơn trình ký gửi "Chị Hương" |
| CEO | Duyệt đơn trình ký gửi "Anh Quý"; uỷ quyền trong ngày cho người khác duyệt thay |
| Trợ lý | Duyệt thay đơn trình ký gửi "Anh Quý" |
| Người giữ quỹ của đơn | Chi và up bill |
| CEO và Admin (superuser ERP) | Cài đặt người duyệt |
| CEO, Sếp duyệt, Kế toán BackOffice, Admin | Xem Lưu trữ và mọi yêu cầu |

Đơn trình ký ghi "Anh Quý" cho người có cấp bậc CEO và "Chị Hương" cho người giữ vị trí Sếp duyệt. Đơn mua và tạm ứng ghi "Sếp duyệt".

Cài đặt có Leader, Trợ lý, Anh Quý, Chị Hương, HCNS mua hàng, và nhóm Đổi thưởng gồm Kế toán thanh toán, Kế toán trưởng (cả hai phải có chức danh "Kế toán", chỉ dùng cho Đổi thưởng).

Mỗi người gắn với một tài khoản đăng nhập ERP. Mọi thao tác được ghi theo tài khoản đó.

## 3. Form theo loại

| Loại | Trường |
|---|---|
| Nguyên liệu, Thiết bị, Đồ dùng hành chính, Khoản khác | Số tiền, chưa chi hay đã chi, ngày cần hoặc ngày đã chi, người nhận, Team thụ hưởng, VAT, nội dung, tệp (bắt buộc bill khi đã chi) |
| Đề nghị tạm ứng | Quỹ, số tiền, ngày cần, nội dung |
| Ký văn bản, Đề xuất chủ trương, Khác | Người duyệt (Anh Quý hoặc Chị Hương), ngày cần xử lý, nội dung, tệp (bắt buộc với Ký văn bản) |

Ghi chú:
- Deadline chỉ chọn ngày, không chọn giờ.
- Tiêu đề là dòng đầu của nội dung.
- Tệp: tối đa 5 tệp mỗi lần trình, mỗi tệp tối đa 20 MB.
- Loại tệp: nhận mọi loại tệp, kể cả tệp rỗng (người dùng chốt 01/12/2026). Tệp không kiểm được nội dung (loại lạ, nội dung không khớp đuôi) chỉ cho tải về, không xem trước trên trình duyệt.

## 4. Luồng

Đường duyệt và hạn mức từng loại ở mục cập nhật ADR-0205 bên dưới. Khi gửi, ERP báo cả luồng, trừ người chi: họ được báo khi tới lượt.

Luật chung:
- Mỗi bước có **Đồng ý**, **Trả về bổ sung** và **Từ chối** (bước chi không có Từ chối; tạm ứng tự tạo không trả về được). Trả về và Từ chối bắt buộc ghi lý do.
- Mỗi người chỉ quyết **một lần** cho mỗi lần trình; đã quyết thì không đổi được.
- **Từ chối đóng yêu cầu. Trả về thì không.** Khi bị trả về, người tạo có hai cách xử lý:
  - bổ sung rồi trình lại: tạo lần trình mới, yêu cầu về đúng người đã trả về, các bước đã đồng ý giữ nguyên;
  - tự bấm "Huỷ yêu cầu".
- Không ai duyệt yêu cầu do chính mình tạo, trừ bước chi.
- **Cập nhật 19/11/2026 (người dùng chốt):** người giữ hai vị trí được duyệt cả hai bước của cùng một yêu cầu. Đường duyệt ghi rõ tên và vai ở từng bước. Luật cũ "không ai duyệt hai bước" bị bỏ.
- Nếu người tạo là người duy nhất giữ vị trí của một bước, bước đó được ghi "bỏ qua".
- Khi một vị trí cần cho luồng đang trống, người tạo không gửi được và ERP báo rõ vị trí còn thiếu.

## 5. Hạn và nhắc

- **Giờ làm việc (đã chốt 19/11/2026):** thứ 2 đến thứ 7, 08:00–12:00 và 13:30–17:30; bỏ ngày lễ trong lịch nghỉ của ERP.
- **Hạn duyệt:** cả luồng xong trong 8 giờ làm việc. Thời gian chờ người tạo bổ sung không tính.
- **Nhắc:** cứ mỗi 2 giờ làm việc, nhắc người đang giữ bước. Quá 8 giờ làm việc thì báo CEO một lần. Tới ngày cần mà chưa xong thì báo người đang giữ.
- **Kênh:** chuông thông báo ERP. WhatsApp bắt buộc theo yêu cầu, nhưng kênh gửi còn chờ OD-30; mã đã có chỗ gắn và đang tắt.

## 6. Lưu trữ

- Lịch có ba chế độ Ngày / Tháng / Năm. Mỗi ô ngày hiện số yêu cầu và chấm trạng thái.
- Dải tổng hợp theo loại yêu cầu (số yêu cầu và tổng tiền); bấm vào để lọc.
- Tìm theo mã, nội dung, người tạo hoặc tên tệp; lọc theo trạng thái.
- Bấm một yêu cầu thì mở popup gồm: những gì nhân sự đã điền, nội dung và các lần bổ sung, ảnh bằng chứng (bấm để phóng to), đường duyệt.
- Có nút tải .zip bằng chứng của kỳ đang xem.
- Chỉ Admin (superuser ERP) xoá được yêu cầu, và phải ghi lý do (người dùng chốt 20/11/2026). Xoá là xoá vĩnh viễn: yêu cầu, đường duyệt, bản ghi tệp, tệp bằng chứng trên ổ đĩa và thông báo ERP của yêu cầu. Chỉ còn một dòng nhật ký hệ thống ghi mã, người tạo, số tệp, lý do và người xoá.

## 7. Ngoài phạm vi bản đầu

- Gửi WhatsApp thật (OD-30).
- Đọc kho tài nguyên từ ASSETCONTROL (OD-32).
- Object storage cho tệp (OD-14).
- Ngân sách và hạn mức chi.

## Cập nhật ADR-0205 (24/12/2026): Loại yêu cầu mới và hạn mức

- Loại tạo mới có tiền: Nguyên liệu, Thiết bị, Đồ dùng hành chính (chỉ HCNS và Sếp duyệt tạo), Khoản khác. Loại không có tiền: Ký văn bản, Đề xuất chủ trương, Khác.
- Đường duyệt:
  - Nguyên liệu: Leader → Sếp duyệt → người giữ quỹ chuyển khoản.
  - Thiết bị: HCNS kiểm tra → Sếp duyệt → HCNS mua.
  - Đồ dùng hành chính: Sếp duyệt → người giữ quỹ mua.
  - Khoản khác: Leader → HCNS kiểm tra → Sếp duyệt → người giữ quỹ chuyển khoản.
- Không quá mốc thì không qua Sếp duyệt: nhân sự 500.000; Leader, CEO và Admin 1.000.000; HCNS 500.000 với Đồ dùng hành chính và 0 với loại khác; nhân sự ở Team không có Leader là 0 với Nguyên liệu và Khoản khác.
- Leader tạo thì bỏ bước Leader. HCNS tạo thì bỏ bước Leader và HCNS kiểm tra. Sếp duyệt tạo thì chỉ còn bước chi. Bước chi và up bill không bao giờ bị bỏ.
- Đã chi: bắt buộc bill mua, ghi ngày đã chi (không ở tương lai), người chi trả lại tiền ở bước cuối. Chưa chi: không bắt buộc tệp.
- Trình ký: người tạo chọn Anh Quý hoặc Chị Hương, chỉ người đó duyệt (Trợ lý hoặc người nhận uỷ quyền thay được Anh Quý); không chọn được chính mình.
- Trả về được ở mọi bước, từ chối hẳn được ở bước Leader, HCNS kiểm tra, Sếp duyệt và CEO.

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
