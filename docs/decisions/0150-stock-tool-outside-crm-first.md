# ADR-0150: Tool tồn kho chạy ngoài CRM trước, sau nhập vào CRM

- Status: `Accepted`
- Date: `2026-12-11`
- Deciders: Người dùng, 11/12/2026. CEO muốn giai đoạn đầu tồn kho là tool báo tin ở ngoài web. Người dùng muốn gộp POS của nhiều Team thành một kho chung, sau này đưa vào CRM, và trả lời "Duyệt" khi xem sơ đồ kiến trúc.
- Related source of truth: [Data ownership](../architecture/data-ownership.md), [CRM contract](../architecture/crm-contract.md), [ADR-0111](0111-ladipage-orders-from-pancake-pos.md), [ADR-0115](0115-crm-reads-sources-only.md), [ADR-0140](0140-backend-nodejs.md)
- Related open decision: [OD-30](open-decisions.md) (kênh WhatsApp) vẫn mở.
- Supersedes: `Không có`. Đây là ngoại lệ được duyệt của quy tắc "không chia microservice theo từng module ở giai đoạn đầu" (AGENTS.md mục 6), chỉ cho tool này và chỉ tới khi nhập vào CRM.
- Superseded by: `Không có`
- Status rationale: Người dùng duyệt ngày 11/12/2026. Chưa lên production.

## Context

- Mỗi Team có POS Pancake riêng. Không có chỗ nào xem tồn kho chung và biết món nào sắp hết.
- MRE thuê kho ngoài. Hàng thật nằm ở kho thuê; POS ghi số tồn.
- API Pancake POS cho đọc số tồn theo từng kho (`products/variations`).

## Decision

1. **POS là số gốc.** Tool chỉ đọc POS (GET), không nhập, xuất, trừ hay sửa tồn. Tool không tự tính tồn từ đơn hàng.
2. **Giai đoạn 1, ngoài CRM:** tool là chương trình riêng `apps/node-backend/services/stock-tool`, dữ liệu riêng, có trang web riêng (xem Sửa đổi 11/12). CRM lỗi thì tool vẫn chạy, và ngược lại. Quy tắc gộp và báo tin nằm ở `packages/crm/src/domain/stock.ts`, dùng lại nguyên khi nhập vào CRM.
3. **Danh tính lấy từ ERP** (thay ý cũ lấy từ CRM): qua API, không đọc CSDL của nhau (xem Sửa đổi 11/12).
4. **Giai đoạn 2, trong CRM:** chép dữ liệu vào CSDL CRM, mở mục Tồn kho, chạy song song khoảng một tuần để so, rồi tắt tool ngoài. Quyền xem theo quyền Team của CRM.
5. **Cách gộp:**
   - cùng một món ở các POS được người có trách nhiệm xác nhận một lần; món chưa xác nhận vẫn được theo dõi theo tên POS;
   - kho mà nhiều POS cùng thấy chỉ đếm một lần; hai POS báo khác nhau thì lấy số nhỏ hơn;
   - luôn tách theo kho, không đưa ra một tổng chung cho nhiều nước;
   - POS không trả lời thì giữ số cũ kèm giờ đọc, không coi là 0, không báo hết hàng từ số cũ;
   - dữ liệu POS khác mẫu thì báo lỗi, không đoán.
6. **Báo tin qua WhatsApp**, gửi riêng từng người: CEO nhận hết, Leader nhận tin của Team mình.

## Sửa đổi 11/12/2026 (người dùng yêu cầu sau khi xem bản chạy thử)

- Tool có trang web riêng, gọn: Tổng quan, Đơn hàng, Vận chuyển, Đối soát (tiền và kho), Khách hàng, Kho (tồn và xuất nhập), Kết nối POS. Thay ý "không có màn hình".
- Đăng nhập bằng tài khoản ERP qua API đăng nhập của ERP. Tool không lưu mật khẩu. Vai trò và Team lấy từ `integrations/crm/context`, hỏi lại ERP mỗi 5 phút; ERP không trả lời thì không cho vào.
- Team nào chỉ xem Team đó, cắt ở server. CEO xem mọi Team. Kho dùng chung vẫn báo đúng số và tốc độ bán nhưng chỉ ghi "Team khác".
- Đơn hàng, xuất nhập cũng đọc từ API POS, lần đầu đọc lùi 30 ngày, giữ 90 ngày. Có lưu tên, số điện thoại, địa chỉ khách (người dùng yêu cầu 11/12); chỉ người được ERP cho xem khách (`can_read_contacts`) mới thấy và tìm được, cắt ở server.
- Đối soát tiền đọc kết quả đối soát của POS (`reconciliation`), không cộng hai loại tiền. Đối soát kho: Leader, CEO nhập số đếm, so với tồn POS lúc đếm; không ghi ngược lên POS.
- Thêm, đổi tên, xóa hàng/kho, phiếu nhập xuất, ghi chú đơn và khách: chỉ lưu trong tool. Hàng POS "xóa" là ẩn, lấy lại được; số của hàng POS vẫn do POS quyết. Hàng tự thêm đếm bằng phiếu nhập xuất trong tool. Leader sửa phần Team mình, hàng dùng chung nhiều Team chỉ CEO sửa; mọi thay đổi có nhật ký. Danh sách Team vẫn do ERP quản lý.
- Leader nối POS của Team mình, CEO nối mọi Team, bằng màn nhập khóa. Khóa nằm trong tệp riêng trên máy chủ, không hiện lại. Một shop chỉ nối một lần. Việc xin CEO đồng ý trước khi dùng khóa thật vẫn giữ.
- Lên production cần khóa ký gọi ERP (`X-MRERP-Service`) như CRM đang dùng.

## Sửa đổi 12/12/2026 (người dùng yêu cầu: Kho MRECOM giữ nguyên, bản THN là source riêng)

- Tool tồn kho của MRECOM (`apps/node-backend/services/stock-tool`) giữ nguyên như mục sửa đổi 11/12 ở trên: đăng nhập bằng tài khoản ERP, tên và logo MR ECOM. Phần bỏ đăng nhập và đổi giao diện từng làm thẳng vào tool này ngày 11/12 đã được trả lại.
- Bản cho demo THN Solutions là một bản chép riêng ở `apps/node-backend/services/stock-tool-thn`: không màn đăng nhập, giao diện và tên THN, logo thuyền đỏ, menu "Sản phẩm THN". Hai bản không dùng chung tệp trang hay tệp của tool; chỉ dùng chung thư viện đọc POS và luật tồn kho trong `packages/`.
- Bản THN không tự đọc POS và không giữ khóa POS. Lệnh `npm run snapshot` của nó chỉ đọc kho số của tool MRECOM (qua một bản sao tạm) và xuất **bản chụp** tĩnh vào `dist/` (git bỏ qua) để đặt vào demo THN trên Cloudflare. Bản chụp chỉ để xem, giữ nguyên tên Team, kho, hàng (người dùng chọn "số thật nguyên tên"), gồm đơn 30 ngày gần nhất cùng các đơn cũ còn đang giao hoặc chưa thu tiền. Không có tên, số điện thoại, địa chỉ khách, không có màn Khách hàng; mã vận đơn chỉ còn 4 ký tự cuối. Đưa lên Cloudflare là bước riêng, cần người dùng duyệt.

## Chưa quyết định

- Tài khoản WhatsApp Business API, số gửi, người nhận (OD-30).
- Khóa POS thật: khóa CRM đang giữ được cấp để đọc đơn. Dùng để đọc tồn phải có CEO hoặc chủ khóa đồng ý.
- Mức "sắp hết" (đang tạm dưới 7 ngày).
- Tên kho "AFG TH 68 MRE" và tên Team "Trend Ads" trong bản chụp là tên thật của MRECOM. Người dùng đã chọn giữ nguyên tên; có đổi riêng hai tên này hay không: chờ người dùng.

## Chưa kiểm trên POS thật

Số tồn POS có đúng với kho thuê không; đơn vị của `selling_avg`; hai shop chung kho có cùng `warehouse_id` không; tên trường trả về. Theo tài liệu Pancake, "Có thể bán" giảm khi đơn ở trạng thái Mới, "Tồn kho" giảm khi Chờ chuyển hàng.

## Consequences

- Thêm một chương trình và một kho dữ liệu phải trông coi cho tới khi nhập vào CRM.
- Khóa POS và token WhatsApp để trong tệp riêng ngoài Git; không in ra log, URL hay tin nhắn. Số điện thoại người nhận cũng vậy.
- Quay lui: tắt tool. POS và CRM không bị ảnh hưởng.

## Kế hoạch

| Bước | Việc | Xong khi | Chờ ai |
|---|---|---|---|
| 1 | Dựng khung tool, chạy trên máy người dùng với POS giả | Tự đọc theo lịch, lưu lịch sử, soạn đúng tin | Không |
| 2 | Nối shop POS dùng thử của người dùng | Số tool đọc khớp số trên màn POS sau từng bước bán, hủy, hoàn | Người dùng tạo khóa API |
| 3 | Gửi WhatsApp bằng số thử của Meta | Người dùng nhận được tin thật | Người dùng tạo app Meta |
| 4 | Nối POS thật của một Team, kèm bảng ghép tên | So với kho thuê một tuần, lệch nào cũng giải thích được | CEO, Leader |
| 5 | Lên máy chủ, nối các Team còn lại | Mỗi Leader nhận đúng tin Team mình | CEO, tài khoản WhatsApp API |
| 6 | Nhập vào CRM theo mục Decision 4 | Hai bên khớp một tuần, tool ngoài đã tắt | CEO |
