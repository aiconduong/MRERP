# ADR-0111: Đơn LadiPage lấy qua POS Pancake, nằm trong ô LadiPage

- Status: `Accepted`
- Date: `2026-11-28`
- Deciders: Người dùng 27–28/11/2026:
  - "lấy pos API (các đơn hàng doanh số từ ladipage, cái mà chúng ta đang thiếu)";
  - "màn kết nối POS thay thế cho nội dung khi bấm vào ladipage hiện tại";
  - duyệt mockup bản gọn ("Ổn, lên kế hoạch");
  - "Viết ADR";
  - "Đồng ý, cập nhật ADR-0111" (28/11): không chờ đơn mẫu; đọc ghi chú chung, Leader chọn ô, xem thử trước khi tính;
  - "Lúc tạo đơn" (28/11): đóng OD-36.
- Related source of truth: [Yêu cầu CRM](../product/crm-requirements.md), [ADR-0094](0094-ads-units-by-platform.md), [ADR-0098](0098-webcake-auto-attribution-and-free-combo.md), [ADR-0107](0107-webcake-workspace-sweep-and-bulk-attach.md), [ADR-0108](0108-every-team-same-automation.md), [ADR-0109](0109-ladipage-form-orders.md)
- Related open decision: OD-36 (đã đóng 28/11)
- Supersedes: `Không có`
- Superseded by: `Không có`
- Status rationale: LadiPage chỉ cho 3 ô liên kết, và cả 3 đã dùng hết. Vì vậy nhiều page không gửi thẳng được đơn về CRM theo ADR-0109. POS Pancake vẫn nhận các đơn đó. Mockup: `output/mockups/ket-noi-pos.html`. Tài liệu API: [Pancake POS Open API](https://pos.pancake.vn/developers/api/en).

## Context

- **Đã chốt:**
  - Đơn LadiPage phải nằm trong doanh số như Webcake, cho mọi Team (ADR-0109).
  - Mã Ads trên form quyết định người nhận đơn (ADR-0098).
  - Khóa không lưu trong CSDL và không trả lại giao diện (ADR-0107).
  - Team chỉ khác nhau ở đầu vào (ADR-0108).
- **Đã thấy trên một đơn POS thật** (28/11, đơn của page Webcake EDU, trạng thái "Đơn Landing"):
  - toàn bộ dữ liệu form nằm ở **Ghi chú → Nội bộ**, mỗi dòng dạng `tên ô: giá trị` (địa chỉ, lựa chọn mua có giá, mã Ads, `link` có utm/fbclid);
  - tiền của đơn POS là **0** cho tới khi nhân viên xác nhận;
  - cột ID có biểu tượng nguồn (chữ "W" cho Webcake);
  - POS có thẻ "Duplicate order" và trạng thái "Đã hủy".
- **Đã chốt 28/11 (OD-36):** doanh số đơn POS tính **lúc tạo đơn**, giống Webcake. Tên các ô của đơn LadiPage không cần biết trước (mục 3).

## Decision

### 1. Vị trí trên giao diện
- **Cấu hình kết nối → Team → Doanh số → ô LadiPage.** Không thêm tab POS riêng.
- Ô LadiPage chỉ còn hai phần:
  1. Dòng tiêu đề: số page, số shop POS, giờ có đơn gần nhất. Hai nút **Cách nối POS** và **Khóa POS**, chỉ Leader của Team và CEO thấy. Nút Khóa POS có chấm đỏ khi có shop lỗi.
  2. Bảng page như hiện tại, thêm cột **Shop**: Page, Shop, Đơn hôm nay, Doanh số hôm nay, Lần cuối nhận đơn, Trạng thái. Thêm trạng thái "Shop lỗi quyền", giữ "Im lặng 3 ngày".
- **Hộp Khóa POS:**
  - dán hoặc đổi khóa (chỉ hiện 4 ký tự cuối);
  - tình trạng đọc;
  - danh sách shop mà khóa thấy, kèm ô "Dùng cho" Team này hoặc "Không dùng". Shop đã thuộc Team khác thì bị khóa;
  - **chọn ô:** ô nào trong ghi chú là mã Ads, ô nào là sản phẩm hoặc lựa chọn mua, ô nào là link. Danh sách tên ô lấy từ các đơn đã đọc, giống tab Mapping của Webcake;
  - **xem thử:** vài đơn đầu tiên đọc theo cách đã chọn (người, page, sản phẩm, tiền), cùng nút **Đúng, bắt đầu tính**;
  - luật lấy đơn: chỉ đơn LadiPage, hoặc mọi đơn trừ đơn Webcake. **Chưa hiện trên màn hình** (28/11): chưa có đơn LadiPage thật trong POS để biết dấu hiệu nhận ra, nên hiện CRM lấy mọi đơn trừ đơn Webcake.
- Số theo Team (CEO), hủy/hoàn (Kế toán) và đơn của tôi (Ads) **không** đặt ở màn này. Các số đó nằm ở Báo cáo, Quản lý đơn hàng và Cần kiểm tra như hiện có.

### 2. Khóa và shop
- Dùng **khóa tài khoản POS** (`pos_user_…`): một khóa đọc được nhiều shop, và `GET /shops` liệt kê các shop đó.
- Khóa lưu trong tệp riêng trên máy chủ, theo Team, cùng cách với khóa đọc Webcake. Chỉ `crm-backend` ghi; worker chỉ đọc.
- Bảng `PosShop` lưu: Team, mã shop, tên, loại tiền (`GET /shops/{id}`), dùng hay không, lần đọc tốt gần nhất, lỗi gần nhất.
  - Một shop chỉ thuộc một Team.
  - Một Team có nhiều shop.

### 3. Đơn POS thành đơn LadiPage
- **Đọc ghi chú chung:** CRM tách mọi dòng `tên ô: giá trị` trong Ghi chú nội bộ của đơn, không gắn cứng tên ô nào. Ô nào là mã Ads, sản phẩm, link thì theo lựa chọn của Leader ở hộp Khóa POS. Gặp tên ô lạ không phải sửa code.
- **Xem thử trước khi tính:** khi một Team vừa nối POS hoặc vừa đổi cách chọn ô, đơn POS chỉ hiện trong ô xem thử, **không cộng doanh số**. Leader bấm **Đúng, bắt đầu tính** thì từ đó mới tính. Bấm xong vẫn đọc bù được các đơn đã có trong lúc xem thử.
- **Giá và thời điểm:** doanh số tính **lúc tạo đơn** (OD-36). Đơn mới ("Đơn Landing") có tiền POS bằng 0, nên giá lấy từ lựa chọn mua trong ghi chú, bằng cách đọc giá đang dùng cho Webcake/LadiPage. Nhân viên sửa đơn hay đổi tiền POS sau đó thì không làm đổi doanh số; trạng thái hủy/hoàn chỉ dùng ở giai đoạn 3 cho Kế toán.
- Mỗi đơn POS được chuyển sang đúng dạng đơn LadiPage của ADR-0109, rồi đi qua luật sẵn có: mã Ads, chống trùng, blacklist, SĐT giả, giá và tỷ giá tháng.
- **Khóa định danh:** (mã shop, `system_id`), vì POS không nói mã đơn là duy nhất giữa các shop. Đơn bị sửa hay gửi lại vẫn chỉ là một đơn.
- **Page:** lấy từ `link` của đơn, cùng cách tính page của ADR-0109. Vì vậy đơn rơi vào đúng page đang có.
- **Chống trùng với LadiPage gửi thẳng và giữa 2 shop:** dùng luật nhóm trùng hiện có (cùng SĐT, cùng sản phẩm, cùng ngày, giữ đơn đầu).
- **Không lấy:**
  - đơn của page Webcake (đã vào CRM bằng đường Webcake). Nhận ra bằng nguồn đơn Webcake của POS, hoặc `link` thuộc page Webcake đã biết;
  - đơn của shop "Không dùng";
  - đơn có `link` thuộc Team khác.
- **Loại tiền:** `order_currency` của đơn, hoặc loại tiền của shop. Tiền USD trong POS là số nhân 100.
- **Không tìm ra mã Ads** thì đơn vào "Cần kiểm tra", không cộng doanh số.

### 4. Ba giai đoạn
1. **Đọc định kỳ.**
   - Mỗi 10 phút, đọc `GET /shops/{id}/orders` theo giờ sửa (`updateStatus=updated_at`), lùi 30 phút, theo trang.
   - Có nút đọc bù theo ngày.
   - 401/403 trên một shop thì shop đó báo lỗi, shop khác vẫn đọc.
   - 429 thì lượt sau đọc lại.
   - Dữ liệu khác mẫu thì dừng và báo, không đoán.
2. **Webhook `orders`.**
   - POS gửi về địa chỉ nhận của CRM, có header bí mật riêng cho Team.
   - Đọc định kỳ vẫn chạy để bù, vì POS chỉ thử lại 2 lần rồi bỏ.
3. **Trạng thái đơn.**
   - Lưu trạng thái POS: hủy, hoàn, đã nhận hàng.
   - Báo cáo có doanh số đã trừ hủy và hoàn, cho Kế toán.

CRM chỉ **đọc** POS, không tạo hay sửa đơn, sản phẩm, khách hàng hay tồn kho.

## Consequences
- Page LadiPage không còn phụ thuộc 3 ô liên kết. Page đã gửi thẳng vẫn chạy như cũ.
- Thêm một kết nối ngoài. Lỗi POS không được làm dừng đơn Webcake hoặc LadiPage gửi thẳng, và một shop lỗi không làm dừng shop khác.
- Migration thêm bảng `PosShop`. Rollback: tắt shop, hoặc gỡ khóa. Đơn đã ghi giữ nguyên.
- **Không cần chờ đơn mẫu.** Đơn thật đầu tiên sau khi Leader nối chính là đơn mẫu, được kiểm ở bước xem thử.
- **Chưa làm được trước khi có:**
  - khóa POS của một shop thử, cài lên máy chủ;
  - danh sách shop của từng Team.
- Phần nhận đơn LadiPage hiện do phiên khác giữ, nên phải hẹn trước khi sửa cùng file.

## Kiểm chứng
- Quyền:
  - Leader của Team và CEO thì được;
  - thiếu quyền, Team khác thì bị chặn;
  - không trả khóa, tên hay SĐT khách.
- Hai shop cùng Team khác loại tiền; shop của Team khác; một shop lỗi, shop kia vẫn đọc.
- Đơn trùng giữa 2 shop; đơn vừa gửi thẳng vừa qua POS; POS gửi lại cùng đơn; đơn bị sửa.
- Đơn không có mã Ads; đơn của page Webcake bị bỏ qua.
- Ghi chú có tên ô lạ, thiếu dòng, xuống dòng giữa link; đọc đúng theo ô Leader chọn.
- Đang xem thử thì không cộng doanh số. Bấm "Đúng, bắt đầu tính" thì mới cộng. Đổi cách chọn ô thì quay lại xem thử.
- Đơn "Đơn Landing" có tiền POS bằng 0: giá lấy từ lựa chọn mua trong ghi chú.
- Giả lập 3.000 đơn mỗi ngày, cả đọc định kỳ lẫn đọc bù.
- Giao diện ở 1440px và 375px, đúng mockup.

## Cập nhật 28/11/2026: đọc thử đơn thật trên dev (người dùng: "Sửa 3 lỗi")

Đọc 3 ngày đơn của shop POS EDU: 3.247 đơn, gần hết là Webcake. Có 18 đơn LadiPage, đều tạo từ tháng 7–9, POS gửi lại vì đổi trạng thái giao hàng. Đơn thật khác mẫu ở trên, nên đổi ba điểm:

1. **Chỉ tính đơn tạo từ ngày Leader xác nhận trở đi.** Đơn cũ POS gửi lại không bao giờ vào tháng cũ. Bảng xem thử cũng không hiện đơn tạo trước hôm nay.
2. **Mã Ads:** dùng ô Leader chọn hoặc ô `ads` trong ghi chú. Nếu ghi chú không có ô `ads`, lấy chữ đầu của `utm_source` trong link đơn (ví dụ `LINHTX - …`, `THAOPV-VIT-…`), hoặc `utm_campaign` khi đó là một mã. Chỉ nhận chữ A–Z/0–9; mã lạ vẫn vào Cần kiểm tra như cũ. Ô `ads` có mà trống thì giữ trống.
3. **Giá và sản phẩm:** nếu ghi chú không có giá, lấy số tiền COD của đơn (`money_to_collect`) theo tiền của đơn, sản phẩm là tên các món trong đơn. Số này là số khách trả, không cộng thêm phí ship.

Bảng xem thử chỉ hiện đơn sẽ được tính, kèm dòng "Lần đọc gần nhất bỏ qua: … đơn Webcake · … đơn tạo trước hôm nay · …".

## Cập nhật 28/11/2026: dán khóa một lần là xong (thay bước xem thử và xác nhận)

Người dùng, 28/11: "tốt nhất là nên làm như cpqc và doanh số hiện tại. Điền API/ token một phát là hiển thị ra hết".

- Shop CRM thấy lần đầu qua khóa được dùng ngay cho Team. Leader tắt shop không phải của Team bằng "Không dùng". Lựa chọn đó được giữ khi dán lại khóa.
- Từ ngày lưu khóa, CRM tính đơn LadiPage **tạo từ ngày đó trở đi**. Đơn cũ không bao giờ được tính.
- Bỏ bước "Xem thử" và nút "Đúng, bắt đầu tính". Bỏ 3 ô chọn Mã Ads/Sản phẩm/Link: CRM tự đọc.
- Bảng LadiPage liệt kê ngay mọi page tìm thấy trong POS. Lần đọc đầu của một shop nhìn lại 3 ngày. Mở một page ra sẽ thấy "Đơn gần nhất trong POS": mã Ads (hoặc "chưa có mã → vào Cần kiểm tra"), tiền, sản phẩm, và nhãn "đơn cũ, không tính" nếu có.

## Cập nhật 28/11/2026: mã Ads theo đúng luật Webcake (người dùng: "Dùng lại luật Webcake")

Đơn POS đi chung đường nhận với đơn Webcake, nên theo đúng ADR-0098: mã Ads của đơn quyết định người. Đơn không có mã, hoặc có mã không phải nhân sự của Team (ví dụ `GD1`), vào **Cần kiểm tra**. Người duyệt thấy người mà quảng cáo Facebook trong link chỉ tới. Không thêm cách nhận mã nào khác.

Bảng LadiPage chỉ đổi nhãn cho khớp luật này: "⚠ chưa có mã" hoặc "⚠ GD1 không phải mã nhân sự", kèm "→ vào Cần kiểm tra, có gợi ý người theo quảng cáo" khi link có mã quảng cáo.

## Cập nhật 01/12/2026: nhiều khóa POS mỗi Team, tự đọc bù 30 ngày

Người dùng, 01/12/2026: "làm cho tôi cấu hình kết nối, doanh số khi nhập ladipage (POS) có thể nhập 2 POS mà không bị ghi đè lẫn nhau" (Thái Lan "Thái 1", "Thái 2"; Trend Phil 1, 2), rồi: "chỉ cần thêm một box để nhập khóa pos thứ 2 và nút + nếu có n pos key là được, bỏ cái đọc bù ngày kia đi, tự động đọc bù luôn trong 1 tháng đổ lại".

- **Nhiều khóa:** mỗi Team có tối đa 10 khóa POS (`PosKey`). Mỗi khóa lưu ở một file riêng và không khóa nào đè lên khóa khác. Hộp Khóa POS có một ô cho mỗi khóa (Đổi khóa / Xóa) và nút **+ Thêm khóa POS**. Không cho dán cùng một khóa 2 lần.
- **Shop:** mỗi shop được đọc bằng đúng một khóa. Shop mà 2 khóa cùng thấy thì đọc bằng khóa dán trước, nên không bao giờ đọc 2 lần. Xóa một khóa thì shop của khóa đó ngừng đọc, trừ khi một khóa khác của Team cũng thấy shop; đơn đã tính vẫn giữ.
- **Tự đọc bù:** dán khóa xong, CRM đọc lại đơn của 30 ngày trước đó, mỗi bước một ngày, cho tới khi bắt kịp hiện tại, rồi đọc 10 phút một lần. Bỏ nút "Đọc bù ngày" và bỏ API xác nhận/đọc bù. Đơn tạo trước 30 ngày đó không bao giờ được tính.
- **Không lùi quá ngày Team bắt đầu trên CRM** (người dùng xác nhận 01/12: "Không, giữ như vậy"): trước ngày đó, doanh số là của Sheet kế toán. Ngày bắt đầu là ngày của khóa nhận đơn Team; với khóa Team dùng chung thì là `new_employee_report_from`. Đơn trước ngày đó không vào hàng chờ, nên không cộng trùng với Sheet.
- **Dữ liệu cũ:** khóa dán trước 01/12 trở thành khóa đầu tiên. Mã khóa trùng mã Team, nên file khóa không phải di chuyển. Shop của khóa đó được đọc lại từ 30 ngày trước (migration 0061).

## Cập nhật 02/12/2026: đơn POS đổi nội dung (người dùng: "Sửa 2 lỗi đơn POS")

- Trên prod có 838 đơn POS bị giữ ở "trùng nội dung" (Thái Lan 794), không bao giờ được tính. Nguyên nhân:
  - 555 đơn: lần đọc đầu chỉ có mã Ads, gói hàng và giá có sau;
  - 283 đơn: nhân viên đổi gói trong POS (Buy 1 thành Buy 2).
- **Luật mới:** POS là nơi giữ đơn. Đơn chưa được tính tiền và chưa có người duyệt thì CRM dùng bản POS mới nhất và kiểm lại từ đầu. Đơn bị loại tự động theo bản cũ cũng được kiểm lại. Mỗi lần như vậy có Audit `webcake_webhook.pos_updated`.
- **Đơn đã tính tiền** vẫn giữ nguyên như trước: không tự đổi tiền, đơn bị đánh dấu "trùng nội dung".
- Chỉ bộ đọc POS của CRM mới bật được luật này (`pos_source`). Webhook LadiPage gửi từ ngoài vào, dù ghi `X-Request-ID: pos-…`, vẫn theo luật cũ.
- Đơn đang kẹt: `pos_orders.requeue_conflicts()` chạy một lần khi deploy. Đơn lấy bản POS mới nhất đã lưu rồi được kiểm lại; đơn đã tính tiền hoặc đã có người duyệt thì không đụng tới.
- "Lỗi tra Ads" của đơn POS Malaysia không phải lỗi POS: mã trên form (DUYKHANH…) chưa khớp ai. Phần này sửa bằng ô Mã Ads của ADR-0121, hoặc theo ADR-0122.
- Kiểm chứng: `test_pos.PosOrderChangedTests` (5 test) và `sim_pos_http`.

## Cập nhật 02/12/2026: tên sản phẩm dài hơn 200 ký tự

- 178 đơn Thái Lan bị kẹt ở `processing_retry`. Lỗi là `value too long for type character varying(200)`: đơn có nhiều sách, mỗi tên sách gồm tiếng Thái và tiếng Anh, nên tên ghép lại vượt 200 ký tự.
- Đã sửa:
  - Ô `WebcakeWebhookInbox.product` và `OrderLine.product` chỉ lưu 200 ký tự đầu.
  - `normalized.product` giữ tên đầy đủ.
  - `identity()` không bỏ tên dài nữa. Khóa chống trùng tính trên tên đầy đủ.
- Chạy thử trên prod trong một transaction rồi hoàn tác: 149 đơn được tính, 20 đơn bị loại đúng luật, không còn lỗi.
- Kiểm chứng: `test_pos.LongProductNameTests`.
