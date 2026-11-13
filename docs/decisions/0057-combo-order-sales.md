# ADR-0057 — Doanh số khách đặt từ combo

- Status: `Accepted`
- Date: `2026-10-31`
- Approval: Người dùng duyệt triển khai kế hoạch tính tiền hàng từ combo, không gồm ship, ghi nhận khi nhận đơn, chỉ tại Quản lý đơn hàng và giữ nguyên tiền tệ nguồn.

Thay giới hạn không bóc tiền từ combo trong ADR-0056 bằng bộ nhận diện v1 nghiêm ngặt: chỉ một dấu bằng, một mức tiền hàng rõ ràng kèm tiền tệ; phí ship riêng nếu ghi rõ, Free shipping là 0. Không suy số lượng sách từ tên combo và không nhân giá combo theo số sách. Mơ hồ, thiếu giá hoặc tiền tệ thì để Cần xác nhận giá. Parser v1 được đóng băng vì migration dùng chung; thay quy tắc tương lai cần phiên bản mới.

MRECRM lưu `CompanyOrderSource.pricing` gồm amount/currency/shipping/source và người/thời điểm xác nhận thủ công. Không ghi nguyên tệ vào Order.value hoặc giá đơn vị VND. Sửa giá yêu cầu quyền nhập, phạm vi hiện tại, version và lý do; ghi audit trước/sau. Sửa preview tăng version batch; sửa đơn/hàng chờ tăng version source.

API danh sách đơn trả `pricing` và `sales` tổng/nhân sự/Team/ngày/sản phẩm trên toàn bộ bộ lọc, tách từng tiền tệ. Mỗi Order được tính một lần; chỉ amount góp vào doanh số. Thiếu giá hiển thị Tạm tính từ X/Y đơn. Combo gắn một sản phẩm nguồn; nếu một đơn có nhiều dòng sản phẩm nhưng không có phân bổ giá, thống kê theo giỏ sản phẩm ghép, không cộng trọn tiền cho từng sản phẩm. Draft form và hàng chờ không tạo doanh số; giữ hàng chờ mới cộng. Không tự trừ đơn hủy/hoàn.

Quyền giữ nguyên: CEO/Kế toán theo scope hiện hành, Leader trong Team, Ads chỉ đọc đơn thuộc phạm vi và không sửa giá hoặc đọc liên hệ khách. API lịch sử giá của đơn tiếp tục theo quyền lịch sử đơn. Không đổi Sheet, báo cáo VND, ranking hay tính lợi nhuận.

Migration 0018 bổ sung JSON pricing và backfill accepted/pending chưa có pricing; bỏ qua giá đã có, ghi audit, tăng version. Sao lưu DB/media trước migration; không reset. Rollback ứng dụng về ảnh trước thay đổi vẫn giữ cột pricing và dữ liệu, không reverse migration để tránh mất giá đã xác nhận.
