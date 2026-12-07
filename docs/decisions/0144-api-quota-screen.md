# ADR-0144: Tab "Hạn mức API" trong CPQC của từng Team

- Status: `Accepted`
- Date: `2026-12-07`
- Deciders: Người dùng, 07/12/2026: "làm một màn hình trong báo cáo chi phí -> cpqc về việc hạn mức bị gọi đến bao nhiêu % và API có thể bị bóp kẹt lại"; "Làm kế hoạch ngay".
- Related source of truth: [Hợp đồng CRM](../architecture/crm-contract.md)
- Related open decision: `Không có`
- Supersedes: `Không có`
- Superseded by: `Không có`
- Status rationale: Người dùng duyệt mockup 07/12/2026: "Duyệt, làm thật".

## Context

Ngày 07/12/2026, sau khi đổi sang Node (ADR-0143), số Facebook tháng 12 về rất chậm. Nguyên nhân: Meta báo app đã dùng khoảng 62% hạn mức, nên bộ đọc Facebook tự giãn nhịp gọi từ 5 giây lên 15 giây. Người dùng không thấy được điều này, chỉ thấy CPQC thiếu.

Hiện có:

- **Facebook:** bộ đọc đọc các header `X-App-Usage`, `X-Ad-Account-Usage`, `X-Business-Use-Case-Usage` trong mỗi lần gọi Meta. Nó đổi nhịp theo mức cao nhất: dưới 60% gọi mỗi 5 giây, từ 60% là 15 giây, từ 80% là 30 giây, từ 90% là 60 giây. Nếu Meta báo thời gian chờ mở lại thì bộ đọc dừng đúng khoảng đó. Các con số chỉ ghi ra log khi nhịp thay đổi, CRM không lưu.
- **Google:** lần đọc bị giới hạn được ghi `error_code = 'rate_limit'` trong bảng lần đọc Google; lỗi quyền được ghi `permission`.
- **Hàng chờ:** lượt đọc Facebook đang chờ hoặc bị hoãn (`collecting`, `deferred`), cùng số ngày tháng này chưa có CPQC.

- **Đã chốt:** Facebook/BM chỉ đọc (ADR-0115). Bộ đọc Facebook tách riêng, CRM không giữ token (ADR-0035).
- **Đề xuất mục tiêu:** chỉ hiển thị số liệu có sẵn, không gọi thêm Meta hay Google chỉ để đo.
- **Đã chốt (07/12):** người xem là CEO, Leader, Kế toán.
- **Chưa quyết định:** giữ lịch sử bao lâu, có cảnh báo hay không (xem phần Câu hỏi).

## Decision

1. **Vị trí.** Người dùng 07/12/2026: nằm trong CPQC của từng Team và là một tab riêng trong CPQC. Cụ thể: Cấu hình kết nối → chọn Team → CPQC có hai tab "Nguồn CPQC" (các ô Facebook Ads, Google Ads… giữ nguyên) và "Hạn mức API" (mới, có chấm màu theo tình trạng của Team). Các màn khác giữ nguyên.
2. **Nội dung, theo Team đang chọn.**
   - **Tài khoản quảng cáo của Team:** từng tài khoản Facebook và Google với % hạn mức riêng (Google không báo %), lần đọc gần nhất, có số đến ngày nào, trạng thái (Đã cập nhật, Đang chờ lượt, Hoãn đến giờ, Lỗi quyền).
   - **Hạn mức chung cả công ty** (thu gọn, mở sẵn khi bị bóp): % app và BM, nhịp đọc 5, 15, 30 hoặc 60 giây, giờ dự kiến mở lại, biểu đồ 24 giờ.
   - Không có đoạn tóm tắt hay giải thích bằng chữ (người dùng 07/12: "bỏ đi, không cần mấy cái thuyết minh"); chỉ số và trạng thái.
   - Trạng thái theo quy tắc của bộ đọc: "Bình thường" dưới 60%; "Đang giãn nhịp" từ 60% đến dưới 90%; "Bị bóp" từ 90% hoặc khi Meta bắt chờ.
3. **Cách lấy số.**
   - Bộ đọc Facebook có thêm một đường dẫn chỉ đọc, trả về số của lần gọi Meta gần nhất:
     - mức dùng theo app, BM và tài khoản quảng cáo;
     - nhịp đọc;
     - giờ dự kiến mở lại;
     - giờ đo.
   - Đường dẫn đó chỉ trả số %, theo app, BM và từng tài khoản; không có token hay URL. CRM tự ghép tài khoản với Team và tên tài khoản mà CRM đã có.
   - Worker CRM lấy mẫu mỗi phút vào bảng mới `crm_domain_apiquotasample`, giữ 7 ngày rồi tự xóa.
   - Google, hàng chờ và ngày thiếu tính từ các bảng CRM đang có.
   - Không gọi thêm Meta hay Google chỉ để đo.
4. **API.** `GET /api/v1/crm/reports/api-quota/?team=` chỉ đọc. Kết quả được giữ trong cache 30 giây. Màn hình tự làm mới mỗi phút khi đang mở. Bộ đọc Facebook trả số ở `GET /v1/usage`; bảng mẫu tạo bằng `apps/node-backend/deploy/sql/0144-apiquotasample.sql` (chỉ thêm).
5. **Quyền.** Người dùng 07/12/2026: "Leaders , kế toán". Người xem là CEO, Leader và Kế toán. Mức dùng là của cả công ty nên ai cũng thấy như nhau; hàng chờ và ngày thiếu thì Leader chỉ thấy Team mình, CEO và Kế toán thấy mọi Team. Server từ chối người khác (fail-closed).

## Consequences

- Thêm 1 bảng (migration chỉ bổ sung), 1 đường dẫn ở bộ đọc Facebook, 1 việc lấy mẫu mỗi phút, 1 API và 1 mục giao diện.
- Phải build lại image và deploy: crm-backend, crm-worker, facebook-reader, frontend.
- Rollback: tắt mục giao diện. Bảng mẫu giữ lại, không ảnh hưởng số báo cáo.

## Test

- **Bộ đọc:**
  - từ các header mẫu tính đúng % và nhịp;
  - đường dẫn mới không trả token, mã tài khoản hay URL.
- **CRM:**
  - lấy mẫu ghi đúng;
  - mẫu cũ hơn 7 ngày bị xóa;
  - khi bộ đọc lỗi, màn hình báo "chưa đo được" và không làm hỏng báo cáo.
- **API quyền:** người được phép, người thiếu quyền, Team ngoài phạm vi, tài khoản đã nghỉ.
- **Trạng thái:** đúng ngưỡng 60/80/90% và trường hợp Meta bắt chờ.
- **Giao diện:** Playwright trên desktop và mobile.

## Câu hỏi cho người dùng

1. ~~Ai được xem~~: đã trả lời 07/12, CEO, Leader, Kế toán.
2. Có cần cảnh báo không, ví dụ dải đỏ đầu Báo cáo chi phí khi Facebook "Bị bóp"? Chưa trả lời: bản đầu không có dải cảnh báo, chỉ chấm màu trên tab.
3. Giữ lịch sử 7 ngày có đủ không? Chưa trả lời: bản đầu giữ 7 ngày.
