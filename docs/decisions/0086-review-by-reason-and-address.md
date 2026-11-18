# ADR-0086: "Cần kiểm tra" chia theo lý do, có địa chỉ khách, một thanh làm việc cho Đơn hàng

- Status: `Accepted`
- Date: `2026-11-18`
- Deciders: Người dùng duyệt mockup `prototype/review-by-reason/` ngày 18/11/2026 ("Duyệt, làm theo").
- Related source of truth: [Yêu cầu CRM](../product/crm-requirements.md), [CRM contract](../architecture/crm-contract.md)
- Related open decision: `Không có`
- Supersedes: phần "Cần kiểm tra nhóm theo ngày đặt đơn" của [ADR-0079](0079-crm-history-window-review-days.md); phần "giữ nguyên thiết kế giao diện" của [ADR-0085](0085-auto-resolve-order-review.md).
- Superseded by: `Không có`
- Status rationale: Sau ADR-0085, hàng chờ chỉ còn 3–4 lý do (VPS 18/11: 34 đơn, 3 lý do). Chia theo ngày làm cùng một việc bị lặp ở nhiều ngày, và đơn hiện chưa có địa chỉ khách.

## Decision

**Hàng chờ chia theo lý do.**
- Mỗi lý do là một khối đóng/mở được. Khối có nhiều đơn hơn nằm trên.
- Trong khối, đơn mới nhất ở trên: ngày đặt giảm dần, rồi giờ đặt.
- Ô thời gian ghi Hôm nay / Hôm qua / dd/mm, kèm giờ theo giờ Việt Nam.
- Đầu khối có: tên lý do, số đơn, tổng tiền, câu hướng dẫn xử lý.
- Số đơn lấy từ server (`reason_counts`) trên toàn hàng chờ đã lọc. Khi mới tải một phần thì ghi rõ "đã tải x".
- Khi các đơn trong cùng khối có kết luận khác nhau, từng dòng ghi kết luận riêng.
- Nút "Kiểm tra lại cả nhóm" chỉ chọn các đơn kiểm tra lại được. Người dùng vẫn chọn lý do rồi xác nhận ở thanh xử lý.

**Giữ nguyên các thao tác của ADR-0074/0085:**
- Ghi nhận cho, Kiểm tra lại, Sửa giá, Mapping sản phẩm.
- Chọn nhiều đơn rồi kiểm tra lại.
- Duyệt nhóm Lệch nhân sự Ads bằng token/version/transaction như cũ.
- Đơn Excel công ty xử lý như cũ.

**Địa chỉ khách.**
- Webcake gửi số nhà, đường dạng chữ (`fields.address`), còn barangay / thành phố / tỉnh dạng mã Pancake (`commune_id`, `district_id`, `province_id`).
- CRM đổi mã ra tên bằng bảng lưu sẵn `crm_domain/geo/ph.json`, tạo từ API địa giới công khai của Pancake bằng `scripts/fetch_ph_geo.py`.
- Khi mở hàng chờ không gọi ra ngoài.
- Mã không có trong bảng thì bỏ qua, không hiện mã thô.
- Địa chỉ hiện ở dòng đơn, chi tiết đơn và nhóm lệch nhân sự.
- Quyền xem địa chỉ giống số điện thoại: chỉ người xem được hàng chờ trong Team của mình. Đơn đối chiếu ngoài phạm vi vẫn bị che.

**Một thanh làm việc cho Đơn hàng**, cùng kiểu với Báo cáo chi phí:
- Bỏ tiêu đề trang, hàng nút và hàng chọn Team riêng.
- Một hàng gồm:
  - Bên trái, các tab: Đã ghi nhận · Cần kiểm tra · Đã kiểm tra.
  - Bên phải, các điều khiển: Team, ô tìm (mã đơn, khách, SĐT, địa chỉ, sản phẩm), nhân sự, Bộ lọc, Tải lại.
- Nút ••• chứa Nhập Excel, Blacklist, Xuất Excel, Lịch sử nhập, Thống kê số đơn. Quyền từng mục giữ như cũ.
- Bộ lọc mở ngày cho mọi tab. Giao hàng, sản phẩm, nguồn, sắp xếp chỉ có ở Đã ghi nhận.
- Team, nhân sự và ngày áp dụng cho cả ba tab và cho xuất Excel.

## Consequences

- API `GET webcake/review/` trả thêm `address` mỗi dòng và `reason_counts`. `GET webcake/review/groups/` trả thêm `address` cho đơn và đơn đối chiếu được phép xem. Không đổi trạng thái, doanh số hay quyền ghi.
- Bảng địa giới khoảng 1,3 MB, chỉ Philippines. Thị trường khác cần chạy lại script với mã quốc gia tương ứng.
- Phạm vi ba tháng của ADR-0079 giữ nguyên.
- Rollback: đặt lại image cũ. Không có migration.
