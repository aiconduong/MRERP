# ADR-0060 — Bảo toàn CPQC và điều kiện xếp hạng

- Status: `Accepted`
- Date: `2026-11-03`
- Approval: Người dùng yêu cầu sửa sau báo cáo kiểm toán CPQC và đồng bộ.


## Tổng %CPQC — yêu cầu mới nhất 11/11/2026

**Tổng kỳ và tổng Team theo ngày luôn tính từ tổng CPQC / tổng doanh số đang hiển thị × 100. Chỉ hiện 0% khi một trong hai tổng thực sự bằng 0.** Cờ thiếu coverage của dòng con không chặn tỷ lệ tổng. Không bỏ tiền của người ẩn hoặc chưa phân bổ. Không thay CPQC, doanh số, số đơn hoặc cơ chế xếp hạng. Tỷ lệ dương rất nhỏ hiển thị <0,01% để tránh làm tròn thành 0%. Metadata thiếu dữ liệu vẫn được giữ riêng.

## %CPQC luôn hiển thị — cập nhật được duyệt 11/11/2026

Yêu cầu trực tiếp mới nhất thay quy tắc ẩn tỷ lệ trước đó: **TUYỆT ĐỐI KHÔNG XÓA %CPQC. Thiếu dữ liệu hiển thị 0%, không để trống hoặc dấu gạch.** Áp dụng ngày, hôm nay, tổng kỳ và nhóm sản phẩm.

- Đủ CPQC và doanh số theo cùng nhân sự/ngày báo cáo, đủ nguồn CPQC được cấp và không có cờ lệch phạm vi/thiếu doanh số: tính CPQC / doanh số × 100. Không đòi qua nửa đêm, không chặn do tài khoản nguồn khác múi giờ Việt Nam. Không đổi biên ngày hoặc số tiền nguồn.
- Doanh số bằng 0 hiện 0%. Thiếu dữ liệu cũng hiện 0% với tooltip trạng thái chưa đủ dữ liệu; không đánh đồng thành bằng chứng doanh số nguồn bằng 0.
- Tổng kỳ giữ tổng tiền đang hiển thị và tính trực tiếp tỷ lệ hai tổng; không cắt bỏ ngày thiếu hoặc chi phí người ẩn. Dòng không có bất kỳ chỉ số nào không tạo thêm phạm vi để đối chiếu.
- Màu tỷ lệ tính được: ≤30% xanh, >30–33% vàng, >33% đỏ. Ô thiếu dữ liệu hiện 0% màu trung tính. Giữ kiểm chứng nguồn Webcake riêng để chẩn đoán, không dùng việc chưa kết nối API đọc lịch sử làm điều kiện chặn mọi tỷ lệ quan sát.
- Không thay CPQC, doanh số, tỷ giá, số đơn, quyết định đơn, Sheet hoặc Apps Script. Bộ nhận webhook và đối chiếu không đổi.

## Quyết định local

**Cập nhật tiếp 11/11/2026 — đã được người dùng duyệt:** hiện %CPQC Tổng kỳ trên tổng tiền đang hiển thị, cho Team và từng nhân sự. Tính tổng CPQC / tổng doanh thu × 100, cùng điều kiện dữ liệu với tổng ngày, không lấy trung bình các tỷ lệ ngày. Quyết định này thay các giới hạn tổng kỳ bên dưới; giữ nguyên điều kiện xếp hạng, dữ liệu tiền và số đơn. Thiếu nguồn CPQC, giá đơn chưa đủ, doanh thu bằng 0 hoặc khác phạm vi vẫn để trống. Không ép tỷ lệ dưới 100%.

Chi phí đã công bố theo tài khoản và tỷ giá policy không biến mất khi chưa nhận diện người. Báo cáo toàn Team của CEO/Leader có dòng `Chưa phân bổ`, UUID nhân sự null; tổng Team bao gồm khoản này, nhưng không gán cho người hoặc cấp hạng. Khi chọn riêng nhân sự hoặc vai trò Ads, không trả khoản chưa phân bổ hay campaign chưa rõ người. Quy tắc chọn campaign/tỷ giá hiện có giữ nguyên; không tự gán DUONGEDU/TUANEDU.

Tài khoản unavailable chỉ chặn lấy mới; các snapshot đã công bố vẫn đọc được trong scope Team hiện hành. Người không còn trong danh mục hiện tại vẫn giữ UUID và metadata lịch sử trong báo cáo Team. Không mở quyền xem chi tiết ngoài scope.

Tỷ lệ và thứ hạng cần cùng tập nhân sự/ngày của doanh số và CPQC, và chi phí đã đủ căn cứ. UI không được bỏ qua ratio_applicable=false. Doanh số bằng 0 không có tỷ lệ hoặc hạng theo tỷ lệ; không trình bày 0% hiệu quả khi vẫn chi tiền. Dữ liệu chưa hợp lệ giữ số quan sát được nhưng rank/profit/ratio null. Tổng cùng phạm vi của một kỳ chưa kết thúc vẫn có thể tính, không buộc đủ mọi ngày tương lai.

Freshness theo đúng SheetDay/batch mà báo cáo đọc, cùng coverage/policy/context; không theo đơn combo khi báo cáo không dùng combo. Thay code tính báo cáo có fingerprint version và sự kiện công bố để làm mới cache Ads/Test qua kênh hiện hành. Test vẫn lấy Kanban.

## Tương thích và triển khai

### Tỷ lệ từng ngày trong nguồn đang kết nối — 11/11/2026

**Đã chốt theo yêu cầu trực tiếp:** ngày nào có đủ CPQC và doanh thu thì hiện `%CPQC = CPQC / doanh thu VND × 100`. Trong ô ngày, đủ CPQC nghĩa là đã có snapshot hoàn chỉnh, đúng tiền tệ cho toàn bộ tài khoản được cấp trong policy của ngày; không đòi xác nhận danh mục đó là mọi tài khoản của công ty. Không sửa cờ `inventory_complete` hoặc khẳng định đủ nguồn ngoài cấu hình.

**Xác nhận mới nhất cùng ngày:** người dùng yêu cầu ngày 11 vẫn hiện tỷ lệ và màu. Tỷ lệ ngày tính trên doanh thu hiện ghi nhận, không chặn theo `sales_scope_partial`; giữ cờ phạm vi để không tuyên bố đã nhận đủ mọi trang. Đủ giá/ship của đơn đã nhận không chứng minh đủ doanh thu. Tổng ngày dùng toàn bộ CPQC (kể cả người bị ẩn/chưa phân bổ) chia tổng doanh thu hiện có, không loại chi phí chỉ vì dòng đó chưa có doanh thu. Không đổi tiền, số đơn hoặc điều kiện tổng kỳ/xếp hạng.

Thiếu CPQC, thiếu tiền, doanh thu bằng 0, chồng nguồn chưa xử lý hoặc lọc riêng tài khoản khi doanh thu vẫn toàn nhân sự thì tỷ lệ trống. Tổng ngày không bỏ phần chi phí chưa có doanh thu; chỉ hiển thị khi nguồn CPQC đủ và tiền các đơn đã nhận không thiếu. Tổng kỳ và điều kiện bảng xếp hạng giữ nguyên; không lấy trung bình tỷ lệ ngày để thay tỷ lệ kỳ.

Tổng hợp sản phẩm chỉ tính ô ngày khi đã ghép sản phẩm, đủ nguồn và không còn khoản chưa xác định sản phẩm có thể làm sai phân bổ trong ngày đang xem. Màu hiện có giữ nguyên: đến 30% xanh dương, trên 30–33% cam, trên 33% đỏ; là trình bày, không chấm KPI/thưởng. Không thay giá trị tiền, số đơn, CPQC, Sheet/Apps Script hoặc dữ liệu đã lưu.

Không migration hoặc sửa snapshot/campaign/nhân sự. API thêm unassigned_ad_cost cho report toàn Team và chi tiết sản phẩm; employee_uuid có thể null cho dòng chưa phân bổ. Dòng này không có nút drilldown cá nhân. Chi tiết sản phẩm ghi riêng khoản chưa phân bổ để không giả vờ đã gán sản phẩm/người. Các consumer bảng hạng bỏ qua UUID null.

Sao lưu trước cập nhật local, đồng bộ image CRM backend/worker/Beat; giữ image cũ để rollback. Không bật inventory_complete, đổi tỷ giá, VIT-only, nguồn doanh số hoặc vượt giới hạn Meta. Nghiệm thu tương đương Sheet live và hai lượt Meta thật giữ trạng thái riêng.

## Kiểm chứng local 03/11/2026

- PostgreSQL QA: 122 kiểm thử backend đạt; frontend: 8 kiểm thử sắp xếp đạt, TypeScript và build đạt.
- Tổng nguồn tháng 10: 55.535,31 USD × 26.250 = 1.457.801.887,5 VND; chưa phân bổ 3.424.050 VND. Đối chiếu bằng phép tổng hợp độc lập với báo cáo. Coverage 31 ngày × 126 tài khoản không thay đổi qua triển khai; không đồng nghĩa đã xác minh đủ mọi nguồn của công ty.
- Doanh số chỉ có 11 ngày; tỷ lệ/hạng Ads tháng 10 trả null. Không tự gán DUONGEDU/TUANEDU.
- ERP đã nhận generation 13 tháng 10 và generation 6 tháng 11 cho cả Ads/Test, không lỗi; thời điểm cập nhật 06:50 UTC ngày 03/11. Test tiếp tục lấy Kanban.
- Kiểm tra giao diện bằng assets đang chạy với API bị chặn và trả snapshot cố định: đúng tổng, tỷ lệ trống, 31 cột ngày, tổng không đổi khi đổi cửa sổ ngày, không lỗi JavaScript. Đây là kiểm tra UI với snapshot, không phải bằng chứng gọi Facebook trực tiếp.
- Backend/worker/Beat có cùng hash cho CPQC và freshness. Sao lưu tại `backups/cpqc-integrity-20261103/`; image rollback có hậu tố `before-cpqc-integrity-20261103`.
- Chưa nghiệm thu tương đương Sheet live hoặc hai chu kỳ Facebook tự động liên tiếp. Giữ nguyên trạng thái chưa xác nhận đủ danh mục nguồn; chưa đổi policy, tỷ giá, schema hoặc snapshot nguồn.
