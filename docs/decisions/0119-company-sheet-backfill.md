# ADR-0119: Đơn có trong Sheet công ty mà CRM chưa nhận thì tự vào doanh số

- Status: `Accepted`
- Date: `2026-12-01`
- Deciders: `Người dùng (CEO)`
- Related source of truth: `docs/architecture/crm-contract.md`, `apps/mrecrm/backend/crm_domain/sheet_backfill.py`, `apps/google-ads-reader/gads.py`
- Related open decision: `Không có`
- Supersedes: một phần ADR-0107 (Nhật ký nhận đơn nằm trong "Cần kiểm tra")
- Superseded by: `Không có`
- Status rationale: `Người dùng duyệt 01/12/2026: "tôi muốn từ giờ chỗ cần kiểm tra không bao giờ hiển thị các đơn bị từ chối hay là page webcake chưa gửi về CRM"; "với các đơn như thế (đã nằm trong sheet nhưng CRM không nhận được thông tin do bị lỗi, bị từ chối, do chưa gắn webhook) đều phải được cộng tự động doanh số và ghi nhận đơn cho nhân sự đó"; chọn nguồn "Cả hai" (Webcake là nguồn chính, Sheet công ty là nguồn vá); duyệt kế hoạch.`

## Context

Ngày 01/12, "Cần kiểm tra" hiện 3 số đơn Webcake "Chưa vào CRM" (#59633, #59663, #59727). Đối chiếu chỉ đọc cho thấy:

- **Hai đơn là đơn thật của TRUNGHM, có trong Sheet data EDU T12:**
  - #59633: 05:09:13, combo 1699 PHP;
  - #59663: 05:47:54.
  - Cả hai đến từ trang `hdglab1137.online/Usb-Sketchup`. Trang này chưa gắn webhook CRM.
- **#59727** không có trong Sheet.
- **CRM không có dữ liệu của chính các số này.** Dòng "Trước/Sau" là đơn liền kề.
- **"Tự đọc đơn" (ADR-0107) đã hỏng từ 26/11:**
  - khóa đọc thấy 33 page nhưng đọc ra 0 đơn;
  - endpoint `pages/page/{id}/form_data` nay trả thông tin page, không trả đơn.
- **Giờ đặt trong Sheet trùng tới từng giây với `inserted_at` của Webcake.**

## Decision

1. **"Cần kiểm tra" chỉ còn đơn CRM có dữ liệu.**
   - "Đơn chưa về CRM" và "Lượt gửi bị từ chối" chuyển sang Cấu hình kết nối → Cấu hình chung, cho CEO/Leader biết page nào cần gắn webhook.
   - Nhãn ghi rõ "CRM chưa có dữ liệu đơn này", và "Đơn liền trước/liền sau (đã có trong CRM)".
2. **Webcake là nguồn chính.**
   - "Tự đọc đơn" đọc đơn của một page bằng `form_data/all?page_id=`.
   - Khóa thấy page nhưng không đọc được đơn nào, trong khi CRM có đơn webhook từ chính các page đó trong cùng khoảng, thì báo `no_order_access`. Màn hình ghi: "Khóa thấy page nhưng không xem được đơn: dán khóa của tài khoản có quyền xem đơn".
3. **Sheet công ty là nguồn vá.** CEO/Leader dán link Sheet (mỗi tháng một tab) ở Cấu hình chung; Enter là thêm.
   - **Đọc:** CRM đọc chỉ-đọc qua google-ads-reader:
     - endpoint `GET /v1/<source>/sheet?id=&gid=`, scope `spreadsheets.readonly`;
     - transport chỉ cho GET tới `sheets.googleapis.com`;
     - dùng service account Google của Team. Team chưa có khóa Google thì dùng khóa Google khác của công ty (cùng service account).
     - Sheet phải được chia sẻ quyền Người xem cho email service account; màn hình hiện email này.
   - **Mẫu cột (Sheet EDU):** A giờ đặt (giờ VN), B tên, C SĐT, D–G địa chỉ, I lựa chọn kèm giá, J sản phẩm, K mã Ads, M link trang. Sheet không đúng mẫu thì báo lỗi, không đoán.
   - **Ghép:** 10 phút một lần, worker lịch sử đọc dòng của hôm qua và hôm nay đã quá 30 phút. Một dòng là cùng đơn với một bản ghi CRM khi cùng SĐT và giờ đặt lệch không quá 2 phút.
   - **Vá:** dòng không ghép được đi qua đúng đường nhập đơn lịch sử Webcake (`webcake_history.import_one`):
     - page theo link trang, vào khóa Team;
     - mã Ads ở cột K chọn người;
     - giá đọc từ chữ lựa chọn;
     - giữ nguyên luật trùng đơn và luật giữ chờ.
     - Mã chưa có người trong Team (THANHNN) hay Leader (TAMVD) vẫn như đơn Webcake: người dùng bảo giữ nguyên.
   - **Không đếm hai lần:**
     - đơn Webcake về sau, cùng SĐT và cùng phút với một đơn đã vá, được ghi là "đã có";
     - số đơn Webcake bị khuyết mà có đơn Sheet nằm giữa hai số liền kề thì hiện "Đã bổ sung từ Sheet" và rời danh sách.
   - **Hiển thị:** cột "Nguồn" ở màn Đơn hiện "Sheet".
4. **Ngoại lệ có chủ đích** với nguyên tắc "never manufacture transactional orders" (`sheet_history.py`). Dòng Sheet là chính đơn Webcake đã tạo, lấy từ bản xuất của công ty, và đi qua cùng mọi kiểm tra.
5. **Giới hạn:**
   - không ghi gì lên Sheet hay Webcake;
   - số đơn không có trong cả Webcake lẫn Sheet (như #59727) thì không cộng;
   - mỗi Sheet tối đa 200 đơn vá mỗi lượt.

## Consequences

- Đơn của trang chưa gắn webhook vào doanh số của đúng người, chậm nhất khoảng 40 phút sau giờ đặt, miễn là Sheet có đơn đó.
- Chất lượng phụ thuộc Sheet. Dòng sửa tay sai SĐT hay sai giờ có thể không ghép được với đơn Webcake. Luật trùng (SĐT, sản phẩm, ngày) là lưới thứ hai.
- Webhook Webcake gửi muộn quá 30 phút cho một đơn đã vá không được kiểm "đã có". Webcake không gửi lại webhook lỗi nên trường hợp này hiếm; luật trùng vẫn áp dụng.
- **Việc của người dùng:**
  - chia sẻ Sheet cho email service account;
  - bật Google Sheets API trong Google Cloud project của khóa nếu chưa bật;
  - Leader dán khóa Webcake có quyền xem đơn rồi bật lại "Tự đọc đơn".
- **Triển khai:** history worker cần chứng chỉ client và mạng riêng của google-ads-reader để đọc Sheet.

## Cập nhật 02/12/2026: tab "Sheet", nhiều Sheet, Sheet chi phí

Người dùng nói: "phần cấu hình chung không cần thiết nữa, cho nhập nhiều sheet như sheet đơn hàng, sheet chi phí và có nút là lưu".

- Tab "Cấu hình chung" đổi thành **Sheet**. Tab chỉ có bảng Sheet đã lưu (Loại, Sheet, Tình trạng, nút bỏ) và một hàng nhập gồm ô chọn loại, ô dán link và nút **Lưu**.
- `WebcakeSheetSource.kind` (migration `0063_sheet_kind`):
  - `orders` (Sheet đơn hàng): giữ nguyên ADR-0119, tự bổ sung đơn.
  - `costs` (Sheet chi phí): người dùng chọn "Đối chiếu, không cộng". Lúc lưu, CRM chỉ đọc thử để chắc có quyền. Sheet này không bao giờ cộng vào CPQC; CPQC vẫn lấy từ API Facebook/Google. Phần đối chiếu sẽ làm khi đọc được mẫu cột của sheet "12. CHI PHÍ MKT".
- Khi Google trả `403 SERVICE_DISABLED` (Google Sheets API chưa bật trong Google Cloud project của khóa), CRM báo `sheet_api_disabled` với lời nhắn đúng là "chưa bật API". Trước đây lỗi này bị báo nhầm thành "chưa chia sẻ".
- Gỡ bỏ cùng đợt: "Tự đọc đơn" (ADR-0107), khóa đọc, nút "Lấy về CRM" và khối "Đơn chưa về CRM / Lượt gửi bị từ chối" trong tab này.
