# ADR-0107: CRM tự đọc đơn mọi page Webcake, và gắn API hàng loạt

- Status: `Accepted`
- Date: `2026-11-26`
- Deciders: Người dùng 26/11/2026:
  - "làm cả 2" (CRM tự đọc đơn + công cụ gắn hàng loạt);
  - duyệt kế hoạch;
  - duyệt mockup ("Ổn, làm tiếp");
  - "nếu cái tự động đọc và lấy page trong cấu hình kết nối thật sự working thì leader sẽ tự khắc điền vào đó và đọc được tất cả đơn".
- Related source of truth: [Yêu cầu CRM](../product/crm-requirements.md), [ADR-0065](0065-webcake-pull-pilot.md), [ADR-0068](0068-webcake-employee-connections.md), [ADR-0098](0098-webcake-auto-attribution-and-free-combo.md), [ADR-0105](0105-webcake-delivery-rejection-log.md)
- Related open decision: OD-35 (giải quyết phần đọc đơn)
- Supersedes: quy tắc "không sửa Webcake hàng loạt" ở ADR-0068 §4, cho phần **thêm** kết nối CRM
- Superseded by: §2 (gắn API hàng loạt) bởi [ADR-0115](0115-crm-reads-sources-only.md) ngày 28/11/2026; §1 (CRM tự đọc đơn) giữ nguyên
- Status rationale: Leader Trend có khoảng 1.620 page. Gắn webhook tay từng page là không khả thi. Page chưa gắn thì mất đơn ("Webcake chưa gửi"). Khóa đọc cũ trả 0 đơn vì CRM gửi sai workspace (144218 thay vì workspace thật) và chỉ dùng `form_data/all`, lệnh trả rỗng ở workspace thật. Ngày 12/11 đã chứng minh `pages/page/{id}/form_data` trả đơn thật.

## Decision

### 1. CRM tự đọc đơn mọi page (Cấu hình kết nối → Cấu hình chung)

- Mỗi Team có một cấu hình `WebcakeWorkspaceSweep`:
  - **workspace Webcake** (gửi trong header `x-org-id`);
  - **khóa đọc** do Leader hoặc CEO dán;
  - công tắc **Tự đọc đơn mọi page**.
- Khóa lưu trong tệp riêng trên máy chủ (`WEBCAKE_SWEEP_KEYS_DIR`), không vào CSDL, không trả lại giao diện (chỉ 4 ký tự cuối). `crm-backend` ghi; `webcake-history-worker` chỉ đọc.
- **Namespace chống trùng** giữ nguyên mã tổ chức đang dùng cho đơn webhook của Team (EDU/Trend: 144218), để đơn đã về bằng webhook không bị nhân đôi. Workspace thật chỉ dùng khi gọi Webcake.
- Mỗi 10 phút, worker tạo một lượt đọc dùng lại `WebcakeHistoryRun` (cùng phân loại, khóa, luật webhook), ở chế độ `pages`:
  1. Đọc danh sách page (`pages/all`, chỉ GET).
  2. Chỉ đọc đơn của page có `total_submissions` khác lần đọc trước, hoặc page mới thấy, nên mỗi lượt thường rất ít lệnh. Lượt đầu đọc mọi page có lượt gửi form.
  3. Đọc `pages/page/{id}/form_data` trong khung thời gian từ lần đọc trước trừ 30 phút tới hiện tại trừ 30 phút. Lần bật đầu tiên chỉ đọc từ đầu ngày hôm đó, để số của các ngày đã báo cáo không tự đổi; ngày cũ lấy bằng "Lấy về CRM".
  4. Đơn mới vào hàng chờ như đơn webhook: mã Ads, trùng, blacklist, giá (ADR-0098). Đơn đã có thì bỏ qua.
- Page chưa từng gửi webhook được gắn vào **khóa Team** (kết nối Team không có nhân sự riêng), như page mới nhận đơn webhook đầu tiên. Page đang thuộc Team khác thì không lấy (`page_unmapped`).
- Lỗi:
  - 401/403 → dừng, giao diện báo "Khóa hết hạn". Khi có khóa mới, lượt sau đọc bù từ mốc cũ.
  - 429 hoặc Webcake tạm lỗi → lượt dừng, 10 phút sau đọc lại (không thử dồn dập).
  - Dữ liệu trả về khác mẫu → dừng, báo lỗi, không đoán.
- Không bắt buộc `WEBCAKE_AUTO_RECONCILE`; bật/tắt theo Team trên giao diện. Lượt tự bù theo tệp cũ vẫn giữ cho Team chưa cấu hình.
- "Lấy đơn lịch sử" và "Lấy về CRM" của Team đã cấu hình cũng đọc theo từng page.

### 1b. Chốt an toàn (phiên backup góp ý 26/11)

- Page chưa từng gửi webhook chỉ được tự gắn vào khóa Team khi mã Ads trên form (ô quen hoặc ô tên lạ trùng đúng mã) là của nhân sự hợp lệ trong **chính Team**. Page của Team khác dùng chung workspace, hoặc form không có mã đã biết, không bao giờ được tự nhập (`page_unmapped`).
- Khóa đọc không thấy page nào thì là lỗi `no_pages_visible` (sai workspace hoặc khóa), không coi là "không có đơn".
- Lượt tự động không nhập đơn trước `new_orders_from` của Team (`before_reporting_start`). Ngày đã có Sheet vẫn bị chặn như lượt lịch sử (`sheet_overlap`).
- Công tắc khẩn: `WEBCAKE_SWEEP_DISABLED=1` dừng mọi lượt tự động, "Lấy về CRM" thủ công vẫn dùng được, không cần quay image.
- Webhook về trễ không làm ghi hai lần: lượt đọc và webhook cùng khóa định danh (namespace, page, display_id). Lượt tự động chỉ lấy đơn tạo quá 30 phút (để webhook về trước).

### 2. Gắn API hàng loạt (tiện ích Chrome `apps/webcake-attach-extension/`)

- Được phép **thêm** kết nối CRM ("Hoàn thành form → Tất cả form") cho nhiều page.
- Giới hạn:
  - không xóa, không sửa tích hợp khác;
  - page đang gửi về cấu hình CRM khác thì bỏ qua;
  - bắt buộc gắn thử 1 page và thấy đơn vào CRM trước khi gắn hàng loạt;
  - xác nhận bằng chữ `GAN N`;
  - dừng khi 401/403/429 hoặc 3 lỗi liên tiếp;
  - chỉ gỡ đúng kết nối công cụ đã thêm.
- Chạy trong trình duyệt của Leader/CEO bằng phiên Webcake của chính họ. CRM không lưu phiên này.
- Lệnh Webcake dùng ở đây chưa được công bố. Webcake đổi thì tiện ích báo "Không đọc được", không đoán. CRM tự đọc đơn (mục 1) là lưới chống sót.

### 3. Giao diện

- Cấu hình kết nối của Team: tab "Nhật ký nhận đơn" đổi thành **Cấu hình chung** (4 dòng: workspace, khóa đọc, công tắc, tình trạng).
- Nhật ký nhận đơn gộp vào **Quản lý đơn hàng → Cần kiểm tra** thành hai nhóm lý do: **"Đơn chưa về CRM"** (có "Lấy về CRM") và **"Lượt gửi bị từ chối"**. Vẫn giữ cách chia theo lý do và thời gian.

## Consequences

- Leader không phải gắn page để có doanh số. Webhook chỉ còn để đơn về nhanh hơn.
- Workspace thật được ghi theo Team, giải quyết phần đọc đơn của OD-35. Việc ghi đơn webhook vẫn dùng namespace cũ. **Chưa xử lý:** khóa nhóm trùng (namespace|SĐT|sản phẩm|ngày) vẫn có thể loại chéo đơn EDU và Trend vì cùng namespace 144218 (OD-35).
- Mẫu dữ liệu của `pages/page/{id}/form_data` chỉ được kiểm một lần (12/11). Lượt đọc kiểm chặt dữ liệu trả về và dừng nếu lạ.
- Rollback: tắt công tắc của Team. Bỏ cấu hình thì `history_config` quay về tệp cũ.
- Migration `0054`: thêm bảng `WebcakeWorkspaceSweep`, và thêm `mode`, `page_ids`, `page_cursor`, `page_counts` cho `WebcakeHistoryRun`.

## Kiểm chứng

`test_webcake_sweep.py`:
- quyền (được phép, thiếu quyền, ngoài Team, không lộ khóa);
- page mới gắn vào khóa Team;
- đơn đã có từ webhook không nhân đôi;
- chỉ đọc page có lượt gửi mới;
- 401 dừng và báo khóa hết hạn;
- dữ liệu lạ dừng.

`test_new_team_no_code_change.py`: Team chỉ nhập workspace và khóa, không gắn page nào, đơn vẫn vào.

## Cập nhật 02/12/2026: đã gỡ bỏ

Người dùng chọn "Xóa sạch". Lúc đó chỉ EDU từng cài tính năng này, đang tắt, và 7 ngày không thêm đơn nào.

- Đã bỏ màn hình, đường dẫn `webcake/manage/sweep/` và lượt tự đọc trong worker.
- `history_config` chỉ còn đọc từ file vận hành.
- Bảng `WebcakeWorkspaceSweep` vẫn giữ nhưng không còn được dùng.
- Xem ADR-0119, mục cập nhật 02/12.
