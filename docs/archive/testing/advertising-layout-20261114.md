# Quảng cáo và thanh mã Ads — nghiệm thu 14/11/2026

Phạm vi: mở rộng bảng Quảng cáo; Ghi chú hiển thị AGENCY; CP Ads nguyên tệ thay cột tỷ giá; thêm tên tài khoản chạy; đưa mã Ads lên cùng hàng với các báo cáo chính. Không sửa số liệu hay công thức.

## Kiểm thử

- 32 kiểm thử backend đạt trên image triển khai, SQLite QA biệt lập không có mạng. Gồm phân quyền hiện hành, số nguồn thiếu, tách tài khoản cùng tỷ giá, tổng tiền, nhãn nhân sự không đổi UUID/phạm vi và projection lịch sử giữ số tiền.
- 15 kiểm thử trình duyệt đạt trên đúng bundle đóng gói từ frontend đang chạy. Gồm chọn nhân sự, lọc, tải lại, lỗi/hồi phục, giữ DOM và cuộn, không navigation document khi chuyển tab, desktop/mobile.
- TypeScript và `git diff --check` đạt. `python scripts/check_docs.py` đã chạy; còn báo trailing whitespace trong các file `error-context.md` tự sinh của các lượt E2E, không có lỗi nội dung tài liệu nguồn trong kết quả này.
- Bộ test CPQC cũ nằm trong image nền có assertion từ policy tỷ lệ/doanh số cũ. QA dùng test CPQC hiện hành của repository, không thay policy đang chạy để làm test cũ đạt.

## Đối chiếu và triển khai

- Đối chiếu trước/sau trên cùng transaction PostgreSQL `REPEATABLE READ READ ONLY`, tắt cache trong phép kiểm tra. Hai nhánh: ngày dùng lịch sử CRM đã lưu và ngày dùng snapshot Facebook.
- Toàn bộ báo cáo ngoài danh sách chi tiết giữ bằng nhau; tổng ngày/nhóm sản phẩm và chi tiết gộp lại theo khóa cũ bằng nhau. CP Ads nhân tỷ giá khớp từng CPQC. Tách tài khoản chỉ làm tăng số dòng chi tiết khi cần, không tăng tiền.
- Đã sao lưu database CRM và cấu hình trên VPS trước triển khai. Chỉ thay frontend và CRM API; các container worker, Beat, reader, webhook, ERP và database giữ nguyên ID. Không migration, không sửa dữ liệu nguồn.
- Image phát hành: `mrecrm-vps:ads-layout-20261114` và `mrerp-frontend:ads-layout-20261114`; giữ image trước để quay lại mà không restore đè database.
- Đã kiểm tra MRE0 trên VPS: bảng Quảng cáo có đủ bảy cột và dữ liệu nguồn; mã LINHTX/LUYENEDU mở đúng phạm vi từ thanh điều hướng cùng hàng.
- Evidence riêng nằm ngoài Git tại `tmp/ads-layout-20261114/`, gồm manifest, log, ảnh desktop/mobile và đối chiếu. Không đưa dòng dữ liệu thật hoặc credential vào tài liệu kiểm thử.

Không thay đổi Sheet, Apps Script hoặc landing page.
