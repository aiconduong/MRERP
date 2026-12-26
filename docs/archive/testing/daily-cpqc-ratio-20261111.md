# Tỷ lệ CPQC theo ngày — kiểm chứng 11/11/2026

Phạm vi: hiển thị tỷ lệ ngày trong nguồn đã cấu hình; không đổi tiền, số đơn, policy nguồn, tỷ giá hoặc điều kiện xếp hạng/tổng kỳ. Quy tắc tại [ADR-0060](../../decisions/0060-cpqc-report-integrity.md).

## Hiệu chỉnh sau đối chiếu phạm vi doanh thu

Kết quả hiển thị tỷ lệ trong lượt đầu bên dưới **không phải nghiệm thu đúng nghiệp vụ**: giá đầy đủ của các đơn đã nhận không chứng minh đã nhận đủ doanh thu cả ngày. Ngày 10/11, CRM chỉ có 35 đơn với giờ nguồn từ 17:40 đến 22:54; không được dùng chúng để tuyên bố tỷ lệ toàn ngày trong khi `sales_scope_partial=True`.

- Đã bổ sung điều kiện chặn `sales_scope_partial` vào tỷ lệ ngày, giữ nguyên tiền và số đơn. Nguồn thiếu doanh thu tiếp tục hiện dấu trống, kể cả khi CPQC đã đủ.
- 88 kiểm thử PostgreSQL đạt trong 11,487 giây, gồm trường hợp 11.866.050/6.338.400: nguồn doanh thu thiếu bị chặn; phạm vi đầy đủ vẫn có thể có tỷ lệ >100%, không chặn hoặc ép trần số học.
- Image hiệu chỉnh: `mrecrm-vps:ratio-sales-scope-20261111`. Sao lưu trước triển khai; 248 Order và 198 WebcakeReportOrder cũ không đổi hash.
- API 01–10/11 sau hiệu chỉnh vẫn là 35 đơn, 15.978.000 VND doanh thu, 358.079.137,5 VND CPQC; không còn ô tỷ lệ được bật từ doanh thu có phạm vi chưa đầy đủ.
- Lượt bổ sung CPQC ngày 11/11 được theo dõi riêng; không nhập doanh thu lịch sử hoặc xử lý lại đơn trong lượt này.

### Kết quả lấy bù CPQC 11/11 trên VPS

- Ban đầu coverage 41/128 tài khoản được cấp; bổ sung đúng 87 tài khoản thiếu, không thay cấu hình nguồn hoặc tỷ giá.
- Lượt `42998ec8-cab1-4089-ade1-360c86c957a2` hoàn tất lúc 11:50:48 giờ Việt Nam, sau 54 phút 46 giây. Tái sử dụng 47 checkpoint đã đọc đủ trang; phần ngày 01–10 của chúng đã được so độc lập với snapshot công bố và không khác. 40 tài khoản còn lại được đọc qua reader hiện hành, giữ pacing và retry.
- Đủ 128/128 coverage ngày 11/11. 87/87 nguồn bổ sung đã công bố và đối chiếu chênh lệch 0; tất cả có spend 0 trong snapshot đã đọc. Đây không phải khẳng định không phát sinh thêm về sau trong ngày hoặc bao phủ tài khoản ngoài cấu hình.
- Đối chiếu độc lập: nguồn quy đổi **17.005.275 VND** = đã phân bổ **16.391.812,5** + chưa phân bổ **613.462,5** + loại **0**. Tổng báo cáo **17.005.275**; chênh lệch **0**; không có lỗi coverage/policy.
- 248 Order và 198 WebcakeReportOrder cũ vẫn nguyên hash; tại cuối kiểm tra có 256/206 bản ghi do webhook mới tiếp tục đi vào. Không thay quyết định hoặc giá đơn cũ. Báo cáo 01–10/11 vẫn 35 đơn, 15.978.000 VND doanh thu, 358.079.137,5 VND CPQC.
- Trình duyệt VPS để mở tự nhận `data_through=2026-11-11` và tải báo cáo mới, giữ bộ lọc; 6 lần tải/5 phiên bản trong lượt quan sát. Không có tỷ lệ được bật khi `sales_scope_partial=True`. Doanh thu vẫn chưa được xác minh đủ phạm vi, nên chưa nghiệm thu tỷ lệ toàn ngày.
- Khôi phục Reload và cờ tự tiếp tục checkpoint trước đợt lấy bù qua luồng hiện hành. Không bỏ checkpoint hoặc làm mất lịch chạy.

## Kiểm thử PostgreSQL QA — lượt đầu, trước hiệu chỉnh

87 kiểm thử đạt trong 11,588 giây: `test_report_ratios`, `test_cpqc`, `test_webcake_reporting`, `test_product_report`, `test_sheet_metrics`, `test_rewards_leaderboard`.

- Đủ chi phí và doanh thu dương: cho tính tỷ lệ ngày.
- Thiếu tài khoản nguồn, giá, ship, doanh thu; doanh thu 0; chồng nguồn hoặc lệch phạm vi tài khoản: không tính.
- Chi phí 0 đã xác nhận và doanh thu dương: 0%.
- Tổng ngày không bỏ qua khoản chi phí không có doanh thu tương ứng.
- Sản phẩm chưa phân bổ không được coi là tỷ lệ sản phẩm đã đầy đủ.
- Giữ điều kiện tổng kỳ và bảng xếp hạng trước thay đổi.

## VPS

- Image API/worker Webcake: `mrecrm-vps:daily-ratio-20261111`, kế thừa `product-dedup-20261111`.
- Sao lưu CRM và cấu hình trước triển khai trong thư mục riêng trên VPS; không migration, không reset.
- Đối chiếu 246 Order và 196 WebcakeReportOrder bằng hash từng bản ghi: nguyên vẹn sau triển khai; blacklist nguyên vẹn.
- Container frontend, Facebook reader, worker và Beat giữ nguyên trong lượt triển khai này.
- API EDU 01–10/11 trước/sau: 35 đơn; doanh thu 15.978.000 VND; CPQC 358.079.137,5 VND. 396 trường tiền/số đơn trong kết quả không đổi.
- Ngày 10/11: LINHTX 187,21%; VIETEDU 125,39%; TRUNGHM 177,54%. Đây là tỷ lệ của doanh thu đang ghi nhận trong CRM, không xác nhận bằng doanh thu toàn bộ ngoài CRM.
- Trình duyệt để mở từ trước triển khai tự chuyển từ 0 sang 6 ô tỷ lệ, không reload trang. Kiểm tra DOM: LINHTX 187,21%, lớp màu đỏ `ads-red`.
- Mốc kiểm tra coverage: 01–10/11 đủ 128/128 tài khoản cấu hình; 11/11 mới 41/128. Không đổi `inventory_complete=False` thành True; không tuyên bố toàn bộ tài khoản công ty đã được bao phủ.

## Màu hiện có

Giữ công thức Decimal/BigInt của `CRMAdsLedger`: làm tròn hai chữ số rồi áp mốc ≤30% xanh, >30–33% vàng, >33% đỏ. Không sửa frontend hoặc layout.

Không truy cập hoặc thay Sheet/Apps Script; không tạo đơn thử trên trang chạy quảng cáo.


## Yêu cầu mới nhất: hiện tỷ lệ ngày 11/11 và màu

Thay thế điều kiện chặn tỷ lệ ngày theo `sales_scope_partial`. Tỷ lệ ngày phản ánh số liệu hiện ghi nhận; cờ phạm vi và điều kiện tổng kỳ/xếp hạng vẫn giữ nguyên. Chi phí của người bị ẩn/chưa phân bổ được giữ trong tử số tổng ngày.

- 90 kiểm thử PostgreSQL QA đạt (13,780 giây), gồm thiếu giá/ship, nguồn chưa đủ, số 0, chồng nguồn, tổng chi phí chưa phân bổ, bất biến dữ liệu và hồi quy Webcake/sản phẩm/xếp hạng.
- Playwright trên frontend VPS, API fixture: tỷ lệ chính xác và ba mức màu đạt. Không thay frontend.
- Image API/worker Webcake: `mrecrm-vps:daily-observed-ratio-20261111`; chỉ thay `report_ratios.py`. Có bản sao DB/cấu hình và image cũ tại VPS. Facebook reader/worker/Beat/frontend giữ nguyên container.
- Hash 256 Order và 206 WebcakeReportOrder trước/sau khớp; blacklist giữ nguyên. Tiền và số đơn các nhóm báo cáo 01–11/11 không đổi; tổng kỳ vẫn không được xác nhận đủ phạm vi.
- API ngày 11/11: CPQC 17.244.937,5 VND / doanh thu 75.691.600 VND; 171 đơn. Tổng tỷ lệ 22,78%.
- UI thật: LINHTX 20,42%; VIETEDU 29,04%; LUYENEDU 25,70%; TRUNGHM 6,31%; TRUONGEDU 23,88%; DATNT 15,65%; DIEPEDU 17,12%. Các ô này và tổng ngày có lớp `ads-blue`, màu rgb(23,74,163). Người chưa có tiền giữ dấu —.
- Trình duyệt mở trước triển khai tự nhận report lần hai, từ tỷ lệ trống sang có tỷ lệ, không reload trang hoặc mất bộ lọc.
- Bằng chứng local: `tmp/cpqc-observed-ratio-20261111/` chứa API trước/sau, UI evidence và ảnh `ratio-11-11.png` (ngoài Git). Không truy cập Sheet/Apps Script, không thay dữ liệu nguồn.
# Bổ sung Tổng kỳ — 11/11/2026

Theo yêu cầu tiếp theo, Tổng kỳ dùng tổng CPQC chia tổng doanh thu đang hiển thị, cùng màu và điều kiện nguồn với tổng ngày. Không lấy trung bình phần trăm ngày; không đổi tiêu chí bảng xếp hạng.

- PostgreSQL QA: 91 kiểm thử đạt (report ratios, CPQC, Webcake reporting, product report, sheet metrics, rewards leaderboard). Test hai ngày 90/100 và 90/900 xác nhận tổng kỳ 18%, không phải trung bình 50%; ngày tương lai vẫn trống, `observed_totals` của ranking vẫn giữ điều kiện cũ.
- VPS image: `mrecrm-vps:period-observed-ratio-20261111`; chỉ thay `report_ratios.py` và `sheet_metrics.py`, không migration. Có bản sao database và cấu hình trước triển khai.
- MRE0 trên VPS: bảng đang mở tự tải lại từ `ratio_applicable=false` sang `true`, Tổng kỳ Team và từng nhân sự có phần trăm/màu. Tổng Team tại mốc kiểm tra: CPQC 375.324.075 VND / doanh thu 96.225.600 VND = 390,05%; 216 đơn. Tỷ lệ trên doanh thu đang ghi nhận, không phải chứng nhận đã đủ doanh thu cả tháng.
- Đối chiếu 363 trường số API trước/sau không đổi. Hash của toàn bộ 266 Order và 216 WebcakeReportOrder hiện có không đổi. Blacklist không đổi; frontend, Facebook reader, worker và Beat giữ nguyên container.
- Bằng chứng cục bộ: `tmp/cpqc-period-ratio-20261111/` (before/after, ui-evidence, screenshot, deploy log); không đưa dữ liệu báo cáo thật vào Git. Không truy cập Sheet/Apps Script hoặc trang quảng cáo thật.
