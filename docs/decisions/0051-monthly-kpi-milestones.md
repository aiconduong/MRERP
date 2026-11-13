# ADR-0051 — Mốc KPI tháng và thưởng theo thực đạt

- Status: `Accepted`
- Date: `2026-10-23`
- Approval: Người dùng duyệt mockup, xác nhận thực đạt là doanh số trừ CPQC trong Thống kê, tỷ lệ nhân toàn bộ thực đạt và yêu cầu triển khai.

MRERP sở hữu đăng ký tháng/Employee, mốc, ý kiến và lịch sử duyệt. Nhân sự có quyền đánh giá bản thân gửi một mốc mỗi tháng, Leader có quyền đánh giá trong Team hiện hành duyệt hoặc trả lại có lý do; không tự duyệt. Đã gửi/duyệt không tự sửa; trả lại cho phép gửi lại, giữ lịch sử/version. Không đặt deadline đăng ký mới khi chưa được chốt.

CRM vẫn sở hữu số liệu. Tái sử dụng projection RankingSnapshot qua API đã có (ADR-0049), lọc Employee UUID tại server; không đọc DB CRM hoặc gọi Meta khi mở đánh giá. Nguồn hiển thị rõ API trực tiếp (CPQC Facebook và số đơn/doanh số Sheet). Chưa hỗ trợ chọn nguồn Sheet đã xác nhận riêng cho KPI.

Các sàn thực đạt 100/130/210/300/400/500/600 triệu ứng với 3/3,5/4/4,5/5/6/6,5%. Chọn bậc cao nhất đạt được, nhân toàn bộ doanh số trừ CPQC; dưới 100 triệu thưởng 0. Decimal, tiền hiển thị làm tròn đến đồng. Mốc đăng ký không quyết định thưởng, chỉ quyết định thông báo đạt/chưa đạt sau Leader duyệt. Không có dữ liệu là null, không thành 0.

Tháng đang diễn ra, thiếu coverage hoặc projection lỗi/chờ cập nhật ghi tạm tính. Kết quả là phép tính từ dữ liệu nguồn hiện hành, không phải lệnh chi trả hoặc quyết toán lương đã khóa. Chưa tự động áp dụng 85% lương, cảnh cáo/nghỉ việc, chưa sửa payroll. Giữ đánh giá KPI cũ và lịch sử. Migration bổ sung, backup trước áp dụng; rollback giữ bảng mới.

Nguồn chuẩn: [yêu cầu HR](../product/hr-expansion-requirements.md), [contract](../architecture/hr-expansion-contract.md).
