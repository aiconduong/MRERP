# Campaign Facebook — kiểm chứng local 14/10/2026

Phạm vi theo [contract](../../architecture/facebook-campaigns-contract.md). Đây là bằng chứng kiểm thử local, chưa phải nghiệm thu dữ liệu Meta thật hoặc khả năng chịu tải production.

## Kết quả

- CRM regression: 124 test đạt; ERP CRM bridge: 7 test đạt.
- Test tính năng `crm_domain.test_campaigns`: 23 test đạt; chạy lại sau thay đổi kiểm tra Account UUID ngoài quyền.
- Bao phủ quyền và lọc trước tổng/đếm, token allow-list, revision, prefix/rename, thiếu/0, Decimal/currency, dữ liệu trùng mâu thuẫn, trang lỗi, transaction rollback, queue lỗi, hết hạn, reset đồng thời qua PostgreSQL và replay.
- Frontend build đạt. Lint exit 0, còn warning của repository, không tuyên bố sạch warning.
- Migration drift không có thay đổi; OpenAPI đã sinh và kiểm tra hợp lệ. Local `manage.py check` đạt, migration 0006/0007 áp dụng thành công.
- QA browser dùng dữ liệu giả riêng: Leader thấy 7 campaign, tổng 1.305,50 USD; Ads thấy 2 campaign của mình, tổng 54,25 USD. Ads không có token hoặc bộ lọc đồng nghiệp.
- Drawer có chi phí theo ngày; Escape đóng; panel mặc định đóng sau reload, đóng panel xóa ô token. Reset lỗi vẫn giữ tổng cũ và thời điểm dữ liệu cũ.
- Desktop/mobile đã kiểm tra; bản sửa mobile giữ tên nhân sự dưới tên campaign và bỏ cột nhân sự riêng ở màn hình nhỏ. Impeccable finish review: ship. Hình QA lưu private tại `.impeccable/review/campaign-local/`.
- Local 4173 đăng nhập bằng tài khoản hiện có và tải được view mới với trạng thái chưa có kết nối Team. Không đổi credential, không copy token CEO, không seed dữ liệu giả vào local.

## Chưa nghiệm thu

- Chưa có token chỉ đọc nhập cho kết nối Team mới; chưa chạy xuyên Meta thật trong tính năng này.
- Chưa đối chiếu số tiền campaign/ngày với Ads Manager và chưa nghiệm thu bằng tài khoản Leader/nhân sự thật của Team.
- Chưa có bằng chứng kiểm thử tải lớn hoặc sự cố production; các test đồng thời là kiểm tra tính nhất quán trong QA cô lập.

Các số QA trên là dữ liệu giả có chủ đích, không phải chi phí thực của công ty. Hướng dẫn nghiệm thu tiếp tại [vận hành local](../../operations/facebook-campaigns-local.md). Thiết kế đầy đủ trong [System Design](../architecture/facebook-campaigns-system-design.docx).
