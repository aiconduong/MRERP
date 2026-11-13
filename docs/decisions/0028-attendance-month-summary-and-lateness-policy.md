# ADR-0028: Tổng kết công tháng và chính sách đi muộn

- Status: `Proposed`
- Date: `2026-10-06`
- Deciders: Người sở hữu sản phẩm MRERP
- Related source of truth: [Yêu cầu Leave/Attendance](../product/leave-attendance-requirements.md)
- Related open decision: OD-13
- Supplements: ADR-0019/0025/0026/0027
- Status rationale: Người dùng đã xác nhận mức tiền tháng theo số lần và cung cấp file tổng kết HR. Luồng chia file toàn công ty, khớp người không có mã trên sheet tổng kết, ngoại lệ và quyền tài chính còn cần refinement. Không suy ra việc thu tiền hoặc trừ lương từ yêu cầu hiển thị.

## Context

Người dùng cung cấp bốn ảnh ngày 06/10: bảng ngày hiện tại, các cột tổng kết HR, phần Công của tôi trùng bảng và bảng chế tài đi muộn. Yêu cầu giao diện là giữ bảng cả tháng, thêm các cột HR, thay phần công cá nhân bên dưới bằng kết quả đi muộn của chính nhân sự.

Các cột được yêu cầu: Ngày công chính thức, Ngày công thử việc, Thử việc 3 ngày đầu, Phép SD, Ngày lễ, Tổng, Muộn, Về sớm, Số ngày nghỉ. Mẫu Cham cong.xlsx đã cung cấp là Chi Tiet theo từng người/ngày; không có đủ các cột tổng kết này. Tổng workdays hiện tại là tổng số công ngày được nhập, chưa chứng minh tương đương Tổng trong bảng HR gồm phép/lễ. Không tự tách công theo employment hiện tại hoặc suy ra ngày nghỉ từ ngày trống/Chủ nhật.

Dữ liệu ngày late/early hiện có đơn vị phút; totals.late/totals.early đang cộng phút. Mẫu nguồn có Đi trễ/Về sớm, Số lần ở phần đầu khối; parser hiện chưa lưu các số lần này. Không lấy phút làm số lần hoặc tự quyết nhiều lần trong một ngày thành một lần.

Ảnh chế tài ghi lần 2 là Xe hỏng tắc đường, lần 3 là 80.000, lần 4 là 160.000, rồi gấp đôi đến lần 11 là 20.480.000. Ảnh chưa xác định mức này là tổng tháng hay khoản của từng lần; chưa nói rõ 0–2 lần, trên 11 lần, miễn trừ và ngày hiệu lực.

## Options considered

### Option A — Nhập bảng tổng kết HR có sẵn

Nhận file có đủ cột tổng kết, dùng mapping mã chấm công hiện có, preview cả bảng ngày và số tổng kết trước khi đăng atomic. Giữ giá trị và đơn vị HR, có cảnh báo khác biệt giữa tổng HR và tổng dữ liệu ngày; không tự sửa số nguồn. Cần mẫu Excel thực tế có các cột ảnh 2 để xác định parser.

### Option B — HR bổ sung tổng kết trên ERP

Giữ nhập Chi Tiet; HR bổ sung các trường thiếu theo từng người/tháng, lưu phiên bản/audit và xác nhận trước khi phát hành. Nhiều nhập tay hơn và cần chốt quyền chỉnh số, conflict, khả năng thay thế dữ liệu. Không mặc định chọn phương án này khi người dùng chưa xác nhận.

### Chính sách tiền

Hai cách hiểu ảnh: 4 lần có tổng 160.000, hoặc lần 3 + lần 4 có tổng 240.000. Không phát hành kết quả tiền khi chưa xác định cách hiểu. Bảng gấp đôi không tự cho phép extrapolate trên 11 lần. Chưa triển khai thu tiền, trừ lương, khoản phải trả hoặc khấu trừ thưởng.

Khoản 2 Điều 127 Bộ luật Lao động nghiêm cấm phạt tiền/cắt lương thay xử lý kỷ luật lao động. Đây là yêu cầu cần đối chiếu pháp lý của chính sách công ty trước khi áp dụng thật, không giải quyết bằng đổi tên một khoản phạt. [Nguồn chính thức Bộ luật 45/2019/QH14](https://datafiles.chinhphu.vn/cpp/files/vbpq/2019/12/45.signed.pdf).

## Decision

**Đã chốt cục bộ qua câu trả lời trực tiếp:** 0–2 lần là 0 đồng; 3 lần là 80.000 đồng; 4 lần là tổng tháng 160.000 đồng, không cộng lần 3 với lần 4. Các mức 3–11 theo bảng người dùng, chưa quyết định trên 11 lần. Xác nhận này chốt cách tra mức, không chốt áp dụng thu tiền/trừ lương hoặc quyền xem tiền của người khác.

Chưa chấp nhận toàn bộ cách triển khai dữ liệu. Không sửa API/database/giao diện đang chạy từ ADR Proposed này. Giữ nguyên bảng công, nguồn private, phạm vi Team và các phiên bản hiện có.

### Bằng chứng Excel HR ngày 06/10

File người dùng cung cấp có sheet **Bảng công**: tháng/năm tại B3/B4, tiêu đề tổng kết H6:P6, ngày Q6:AT6 và 80 dòng nhân sự 9–88. Đã đọc đủ chín trường số tổng kết và giá trị ngày 01–30/09/2026. Các công thức có giá trị cache; bộ đọc mới phải lấy giá trị đã lưu, không thực thi công thức hoặc tự thay số HR. Tổng M bằng H+I+J+K+L trên các dòng được kiểm tra. Phần chú giải dưới bảng không phải nhân sự.

Sheet Bảng công không có mã nhân viên. Hai sheet chi tiết có mã trong đầu khối; nối họ tên được chuẩn hóa Unicode/khoảng trắng trong **cùng file** cho kết quả duy nhất ở 71/80 dòng, còn chín dòng cần kiểm tra. Đây chỉ là kiểm tra liên hệ giữa sheet, **không phải** tự ghép tên với Employee ERP hoặc ghi mapping. Những dòng thiếu/không duy nhất phải được HR xác nhận; không chọn kết quả gần đúng.

Sheet **Phạt** có bảng J3:K12, mức lần 3 là 80.000 đồng và các mức sau khớp ảnh. Không lấy quy tắc từ sheet TỔNG có nhãn/mức khác. Không lưu file thật, tên người thật hoặc dữ liệu thật vào Git/fixture; kiểm tra file chỉ đọc, chưa nhập vào database local.

File là bảng toàn công ty, luồng hiện tại vẫn Team-scoped. Cần chốt một lần nhập toàn công ty và fan-out về Team, hoặc giữ nhập riêng từng Team. Không tự phát hành file gốc toàn công ty cho Staff/Leader theo quyền xem một Team; định nghĩa lại nguồn protected download trước khi mở luồng toàn công ty.

## Remaining open questions

- Luồng file toàn công ty hay riêng Team; khớp chín dòng chưa có mã duy nhất giữa các sheet như thế nào? Thiếu trường/cache phải hiện chưa có dữ liệu hoặc lỗi rõ ràng, không mặc định số 0.
- Trên 11 lần, miễn trừ và ngày hiệu lực được xử lý thế nào? 0–2 lần và tổng 4 lần đã được xác nhận ở Decision.
- Số lần lấy nguyên tổng HR hay tính từ sự kiện/ngày? Trường hợp thiếu ngày, số lần khác chi tiết, nhập lại hoặc đổi phiên bản xử lý thế nào?
- Áp dụng tiền thật có phù hợp pháp luật? Nếu chỉ mô phỏng để duyệt, không được biến thành khoản phải nộp của nhân sự.

## Security and authorization impact

Nhân sự được yêu cầu xem kết quả riêng của mình. Kết quả tiền không nằm trong shared monthly_grid mà mọi thành viên Team được đọc. Quyền HR/CEO/Leader với khoản tiền, capability, scope, field policy và audit cần được chốt; không tự kế thừa quyền xem bảng Team thành quyền xem mọi khoản tiền. Không đổi Identity/credential/mapping.

## Data and contract impact

leave_domain sở hữu dữ liệu công; mapping vẫn source_code → Employee UUID. Nếu được duyệt, số tổng kết phải có nguồn, tháng, phiên bản, giá trị nullable và đơn vị. Quy tắc tiền phải có version/ngày hiệu lực, không tự đổi lịch sử khi cấu hình thay đổi. Retention file ba tháng không xóa số công đã nhập; không thể tái lấy tổng kết từ file nguồn đã bị dọn. Không tự backfill từ ảnh hoặc hồ sơ employment hiện tại.

## Rollout and rollback

Chờ câu trả lời và mẫu dữ liệu trước migration hoặc rollout. Sau chốt cập nhật contract/requirements và backup trước migration. Rollback giữ dữ liệu nhập/phiên bản; không reverse để xóa dữ liệu tài chính. Không deploy VPS trong phạm vi này.

## Validation

Đối chiếu nguồn tổng kết, phân biệt blank/zero, số phút/số lần, công có phép/lễ và thiếu ngày; kiểm mapping, atomic replacement, version conflict và lịch sử. Các endpoint riêng cần allowed/missing capability/out-of-scope/redaction/account/employment tests. Kiểm quyền Staff chỉ chính mình, không tiền đồng nghiệp ở bảng chung; UI desktop/mobile và dữ liệu chưa có không hiện 0đ mặc định. Test tiền chỉ sau khi policy được xác định.

## Approval record

Người dùng nêu yêu cầu giao diện, cung cấp bảng tham khảo, trả lời “160000, đúng từ lần thứ 3 mới tính”, rồi cung cấp workbook HR tháng 09/2026. Đã kiểm tra cấu trúc/giá trị chỉ đọc. Phương án tổng thể giữ Proposed vì các câu hỏi còn lại; không có xác nhận hoàn tất hoặc áp dụng thu tiền/trừ lương.
