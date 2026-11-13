# ADR-0039: Nhập Excel công tháng và đối chiếu giờ

- Status: `Accepted`
- Date: `2026-10-21`
- Deciders: Người sở hữu sản phẩm, xác nhận trực tiếp trong hội thoại.
- Related source of truth: [Leave/Attendance](../product/leave-attendance-requirements.md)
- Related open decision: OD-13 (một phần)
- Supplements: ADR-0019/0025/0026/0028
- Status rationale: Người dùng duyệt mockup và yêu cầu triển khai local với file tháng 9; HR ghép lần đầu, nhớ liên kết, giữ công/nghỉ HR, mốc 08:03 và 17:30, không cộng/trừ KPI.

## Decision

MRERP leave_domain nhập Excel tháng toàn công ty vào bản xem trước riêng HR, không phát hành file toàn công ty qua bảng Team. Ghép mã chấm công → Employee UUID bằng lựa chọn HR; liên kết đã xác nhận dùng lại. Tên trùng/không khớp không tự gán ERP. HR lưu nháp liên kết để tiếp tục sau tải lại. Chỉ xác nhận nhập mới công bố công. Không tự tạo Employee/account.

Mẫu gồm Bảng công, Thử việc, Chính thức. Tổng công lấy cột M và số nghỉ cột P của Bảng công; không thay bằng tổng ngày hay suy ngày trống. Nối giữa các sheet theo tên Unicode/khoảng trắng/hoa thường chính xác và duy nhất trong cùng workbook; HR chọn dòng tổng kết nếu không khớp. Thiếu khác 0.

Ngày được kiểm đồng thời theo tháng/năm báo cáo, thứ và chuỗi ngày trong khối. Chỉ sửa ngày/tháng bị đảo khi có đúng một ứng viên thỏa cả ba; mâu thuẫn chặn nhập. Không sửa workbook gốc; giữ vị trí và ngày nguồn. Không thực thi công thức, chỉ lấy cache. Chỉ số giờ tổng bị lưu thành ngày ghi thiếu và dấu lỗi nguồn, không đoán; số công hợp lệ vẫn giữ nguyên.

Giờ vào đầu tiên sau 08:03 hoặc giờ ra cuối cùng trước 17:30 được đánh dấu tương ứng; đúng mốc không đánh dấu. Mỗi loại đếm một ngày một lần. Thiếu giờ hiển thị riêng, không tự tạo vi phạm. Đây là quan sát giờ, chưa xét ca/nghỉ/miễn trừ và không khấu trừ công, lương, KPI hoặc sao.

## Security and consistency

Cho phép nhập riêng những mã đã ghép đầy đủ. Các dòng còn lại giữ trong nháp HR; không yêu cầu tạo toàn bộ nhân sự trong Excel. Lượt nhập con có receipt để gửi lại không cộng trùng. Liên kết ERP chỉ được ghi nhớ sau khi xác nhận nhập thành công.

HR có capability import xem nháp do mình tạo. Leader chỉ Team quản lý active, nhân sự chỉ own theo API công riêng; không đưa punches/nguồn toàn công ty vào bảng chia sẻ. Kiểm lại employment, liên kết, phạm vi và baseline khi xác nhận; giữ transaction/idempotence. Không đổi mapping đã công bố trong luồng nhập.

## Rollout and rollback

Không migration: dùng AttendanceImport.source và AttendanceRecord.data hiện có; tổng HR gắn dòng đầu tháng. Backup DB trước đưa bản xem trước thật vào app. Test dữ liệu giả trong QA, không seed DB local. Rollback image giữ dữ liệu/lịch sử. Không deploy công khai.

## Remaining open questions

KPI dựa trên chi phí chưa có công thức. Miễn trừ/ca và chế tài tiền ADR-0028 vẫn mở. Không OCR, máy chấm công hoặc production rollout.

## Validation

Ngày đảo/không khớp, ranh giới phút, thiếu giờ, công/nghỉ nguồn, ghép tổng HR và ERP, nhớ liên kết, replay/replacement/conflict; API allowed/denied/scope/account; desktop/mobile và backup/deployment local. Kết quả kỹ thuật không thay HR xác nhận nhân sự.
