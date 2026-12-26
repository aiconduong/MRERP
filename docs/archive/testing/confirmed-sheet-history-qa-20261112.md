# Kiểm chứng lịch sử Sheet — 12/11/2026

Phạm vi theo [ADR-0076](../../decisions/0076-confirmed-sheet-history.md): công bố lịch sử đã được người sở hữu xác nhận, không tạo đơn giao dịch giả hoặc sửa snapshot Facebook/Webcake. Dữ liệu thật, file nguồn, checksum và báo cáo đối chiếu lưu riêng ngoài Git.

## Kiểm tra tự động

- `crm_domain.test_sheet_history`: 32 test chạy thành công, gồm 8 test lịch sử và 24 test CPQC được nhập lại từ fixture helper. Kiểm tra idempotence, baseline conflict, scope, alias có xác nhận, không lộ trường doanh số gốc phụ trong response 90%, cache, ngày live và trace nguồn.
- Ngày lịch sử không phát sinh doanh số vẫn giữ số 0 khi lọc sản phẩm theo nhân sự; không biến thành null gây lỗi kiểm tra tổng.
- Bộ mở rộng Sheet/product/ratio/Webcake: 69/70 thành công. Test `ProductWebcakeTests.test_named_product_daily_ratio_requires_cost_coverage_and_complete_money` vẫn đòi reconciliation độc lập theo policy cũ. Chạy cùng test với nguyên module `product_report.py` lấy từ bản production trước thay đổi cũng thất bại giống hệt. Không sửa policy tỷ lệ hoặc test này trong thay đổi lịch sử.
- Frontend build thành công. Bundle đang phát hành được kiểm tra 5 trường hợp: tỷ lệ tính được, thiếu coverage, sales partial, thiếu tiền và chi phí bằng 0.

## Kiểm chứng trên VPS

- Đối chiếu đủ từng ô nhân sự/ngày với dữ liệu nguồn trước và sau công bố. Kiểm tra doanh số 100% và projection 90% đúng một lần.
- Trong transaction nhập, kiểm tra tổng ngày, nhân sự, kỳ và sản phẩm khớp; ngày ngoài phạm vi giữ nguyên; số lượng bản ghi Order/CampaignDay/WebcakeReportOrder không đổi. Gọi lại cùng bản công bố trả về cùng batch.
- Sau commit, đọc lại qua đường cache bình thường; toàn bộ bộ lọc nhân sự sản phẩm khớp lịch sử. Tổng tháng bằng tổng các ô ngày đang hiện hành. Đơn live mới trong các lượt đọc sau được phản ánh trong tổng kỳ.
- Có backup PostgreSQL trước ghi, manifest backup đọc được. Triển khai overlay từ đúng image hiện hành; container worker, beat, reader và database giữ nguyên ID.
- Ngày đang đồng bộ còn thiếu coverage nguồn không được hiển thị 0% giả; hiển thị — và lý do. Không tuyên bố đã có đủ dữ liệu ngày đó chỉ vì sửa xong hiển thị.

Không lưu số liệu tài chính, tên nhân sự thật, credential hoặc bản xuất production trong tài liệu này.
