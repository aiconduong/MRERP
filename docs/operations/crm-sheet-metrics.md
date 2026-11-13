# Nhập số liệu Sheet vào Thống kê

**Đã chốt:** [ADR-0033](../decisions/0033-crm-sheet-metrics.md). Chỉ CEO/Kế toán có CRM grant nhập; Leader/Ads đọc tổng hợp Team.

1. Mở Thống kê → Nhập số liệu Sheet. Chọn Team và kỳ trong một tháng.
2. Trong một vùng tạm của Sheet, đặt ba cột liền nhau: `Ngày`, `Mã nhân sự`, `Doanh số`. Copy giá trị A/H/M từ DỮ LIỆU GỐC, đúng Team/kỳ. Không copy tên, điện thoại hoặc địa chỉ khách.
3. Tương tự tạo ba cột `Ngày`, `Mã nhân sự`, `CPQC` từ A/C/E của CPQC. Dán vào ô nguồn chi phí.
4. Số Việt Nam: `242.352,125`; ngày `2026-10-01`, `01/10/2026` hoặc `01/10` (năm kỳ nhập). Nguồn trống phải xác nhận Không phát sinh, không để ô tiền trống thay 0.
5. Bấm Xem trước. Mã không khớp ERP phải chọn dropdown rồi xem trước lại. Kiểm tra cảnh báo dòng trùng, tổng trước/sau/chênh lệch và chi tiết người/ngày.
6. Xác nhận đủ cả hai nguồn cho toàn Team trong kỳ. Thay thế kỳ đã có dữ liệu cần lý do. Xác nhận và xem báo cáo sẽ chuyển sang nguồn Sheet đã xác nhận.
7. Lịch sử nhập Sheet mở lại kết quả và nguồn còn hạn. Dùng lại bản cũ cần Xem trước để tạo bản mới, sau đó xác nhận; không hoàn tác trực tiếp.

Số đơn đếm dòng, doanh số và CPQC cộng giá trị đã dán. Không loại trùng tự động; không tính lại combo, tỷ giá hoặc hệ số. Preview lỗi chặn cả đợt. Conflict yêu cầu xem trước lại. Bản đã công bố chỉ thay thế toàn bộ sau transaction thành công.

Nguồn Sheet độc lập nguồn Đơn & chi phí CRM. Ngày chưa công bố và người chưa có dữ liệu không thành 0; nếu kỳ thiếu ngày/Team, tổng kỳ chưa áp dụng. Doanh số 0 trong phạm vi đã xác nhận cho tỷ lệ 0%. Không có liên kết Xem đơn vì chưa nhập đơn vào CRM.

Các giá trị đã làm tròn trên Sheet chỉ đối chiếu được theo dữ liệu đã dán. Chưa kết luận khớp giá trị nền hoặc số thực tế nếu chưa có kỳ ổn định được Kế toán xác nhận.

## Vận hành local

Backup CRM trước migration `0005_sheetday`. Chỉ bổ sung bảng công bố; giữ nguyên Order, AdCost và hiệu suất. Rollback code không reverse migration xóa dữ liệu. Worker retention xóa dòng nguồn sau 90 ngày, giữ tổng/audit. Không gọi Google hoặc Facebook cho luồng này.


## Nhập theo nhân sự — cập nhật được duyệt 13/10/2026

**Đã chốt theo yêu cầu tiếp tục nâng cấp:** mặc định chọn Team và một nhân sự ERP trước khi nhập. Nguồn chi phí gồm Ngày/CPQC; nguồn đơn gồm Ngày/Doanh số, mỗi dòng là một đơn. Nhận TSV dán hoặc file XLSX/CSV/TSV hai cột theo mẫu, không chạy công thức. Có thể chỉ cập nhật một nguồn. Nguồn không chọn và nhân sự khác được giữ nguyên; ngày không phát sinh chỉ thành 0 trong nguồn/người/kỳ đã xác nhận. Chưa nhập giữ null, tỷ lệ chỉ có khi đủ cả doanh số và CPQC.

API sheet_metrics bổ sung employee_uuid và sources (orders/costs), orders_file/costs_file tùy chọn. Nếu có employee_uuid, server kiểm nhân sự thuộc Team hiện hành; không cần mapping/mã trong dữ liệu. Không truyền employee_uuid giữ luồng nhập Team cũ. Preview lưu phạm vi, nguồn, baseline; commit atomic merge người/nguồn, kiểm xung đột Team/ngày và lý do thay thế. Metadata nguồn/ngày giữ phiên bản riêng từng nguồn; dòng raw private 90 ngày như trước. Không thay Order/AdCost, quyền hoặc bố cục bảng.

Acceptance bổ sung: chi phí trước rồi đơn; nhập lại chi phí không đổi đơn/người khác; null khác 0; sai Team/UUID; file công thức/cột thừa/sai ngày; preview cũ conflict; lịch sử phục hồi đúng phạm vi; desktop/mobile. Local, không seed dữ liệu đang dùng.


## Thứ tự nhân sự — 14/10/2026

Theo yêu cầu người dùng, bảng theo ngày xếp nhân sự theo tổng doanh số trừ tổng CPQC giảm dần trong kỳ lọc, trước phân trang. Không đổi khi cuộn/chọn cửa sổ ngày. Người thiếu tổng hoặc hai chỉ số không cùng phạm vi ngày xếp sau người đủ dữ liệu; không coi thiếu CPQC là 0. Đồng điểm giữ thứ tự nguồn ổn định. Phép trừ này chỉ dùng sắp xếp, không đổi tên doanh số thành lợi nhuận hoặc thay các chỉ số, không ảnh hưởng bảng hiệu suất tháng.
