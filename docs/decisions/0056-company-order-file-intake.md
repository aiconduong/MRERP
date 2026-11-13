# ADR-0056 — Nhập file đơn hàng công ty

- Status: `Accepted`
- Date: `2026-10-31`
- Approval: Người dùng yêu cầu triển khai kế hoạch nhập file công ty, loại Draft form, giữ nghi trùng chờ kiểm tra; số đơn tại Quản lý đơn hàng trước, API Webcake nối sau.

MRECRM sở hữu tiếp nhận và Order. Giữ mẫu XLSX CRM cũ; thêm company_orders cho file không tiêu đề. Cột A là thời điểm, B–G liên hệ, I gói mua, J sản phẩm, K mã nhân sự nguồn, M landing page, T dấu Draft form. Không diễn giải paid trong UTM là đã thanh toán. Múi giờ nguồn mặc định Asia/Ho_Chi_Minh, cho chọn trước preview; ngày đơn và khóa nghi trùng theo ngày nguồn. Không suy tiền hoặc số lượng từ mô tả combo; Order.value và OrderLine.quantity/unit_price nullable, tổng tiền thiếu thành null.

Ghép mã nguồn bằng reference hiện hành và lịch sử CampaignRecognition đã gắn UUID. Không fuzzy tên, không dùng mã chấm công. Chưa khớp yêu cầu chọn nhân sự thuộc Team hợp lệ; preview hiển thị Team và commit kiểm lại reference. Lưu Team nghiệp vụ tại thời điểm nhập, không chuyển đơn theo Team mới của nhân sự.

CompanyOrderSource lưu fingerprint SHA-256 của dãy giá trị gốc (bỏ ô trống cuối), khóa nghi trùng, nguồn file/dòng, payload, Team/Employee, trạng thái và lịch sử xử lý. Không dùng hash làm bằng chứng hai giao dịch thực tế giống nhau; fingerprint chỉ chống nhập lại cùng dòng nguồn. Dòng giống hoàn toàn đã có không ghi lại. Cùng điện thoại chuẩn hóa, sản phẩm chuẩn hóa hoa/thường/khoảng trắng và ngày nguồn là nghi trùng. Không tự suy mã quốc gia. Nhóm mới giữ toàn bộ trong hàng chờ; đơn cũ được giữ, dòng mới chờ. Giữ riêng hoặc loại cần lý do/version/quyền server và audit. Pending/excluded không tạo Order, không tính tổng. Draft form bị loại trước kiểm mapping, vẫn có thống kê trong batch.

Mutation dùng mutex CRM và transaction chung, recheck classification trước commit; thay đổi từ preview trả 409. Retry batch đã commit không ghi lại. Dữ liệu sai chặn commit toàn batch; hàng chờ là kết quả hợp lệ có chủ ý. Quyền dùng policy CRM hiện hành; Ads không nhập/đọc nguồn/xử lý hàng chờ và không nhận PII. Không mở rộng quyền qua bảng tổng hợp.

Số đơn tại Quản lý đơn hàng là số Order trong bộ lọc, tính một lần/đơn và gồm cả đơn hủy nếu không lọc trạng thái. Group theo ngày/Team/nhân sự/sản phẩm; một đơn nhiều sản phẩm được đếm một lần trong mỗi nhóm sản phẩm, không cộng các nhóm sản phẩm để suy tổng. Thống kê nguồn Sheet/Facebook+Sheet và ranking giữ nguyên. Không phát outbox ranking khi nhập file này.

Giữ XLSX 10 MB/5.000 dòng, chống công thức/macro/zip quá 50 MB, retention file 90 ngày. Sao lưu trước migration 0016; không reset/seed. Rollback giữ schema và dữ liệu, không chạy app cũ xử lý tiền null. Kết nối API Webcake và thay nguồn số đơn Thống kê là đợt riêng.


Cập nhật 31/10/2026: File đơn hàng công ty không cung cấp trạng thái giao hàng; đơn nhập và đơn được giữ từ hàng chờ dùng “Chưa có dữ liệu giao hàng”. Migration 0017 sửa mặc định “Chưa giao” chỉ cho đơn có nguồn nhập công ty, phiên bản 1 và chưa có audit chỉnh sửa; ghi audit và tăng phiên bản. Không suy ra đã/chưa giao từ UTM. Quản lý đơn hàng giữ tìm kiếm ở ngoài, các bộ lọc chi tiết mở bằng nút Bộ lọc có số điều kiện đang áp dụng.
