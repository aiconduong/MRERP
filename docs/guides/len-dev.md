# Tự động đưa Staging lên dev.mrecom.vn

Gộp vào `Staging` → dev cập nhật ngay, khoảng 2 phút. Phần **Kiểm tra** (đủ test) chạy song song, không chặn dev; đỏ thì người gây ra sửa ngay.
Bản không khởi động được thì dev tự về bản cũ.
Xem ở GitHub, tab **Actions**, mục **Lên dev**.

- Dev luôn bị thay bằng bản `Staging` mới nhất. Bản thử đưa tay lên dev sẽ mất ở lần gộp kế tiếp.
- Dev có worker ERP (nhắc việc, khoản định kỳ, dọn dữ liệu quá hạn 30 ngày / 6 tháng / 3 tháng), cập nhật theo mỗi lần lên.
- Không đụng production. Dữ liệu dev giữ nguyên.

## Khi báo `DỪNG: … thay đổi bảng dữ liệu`

File SQL mới hoặc vừa sửa trong `apps/node-backend/schema/` phải có người chạy trên dev trước, dev chưa đổi gì cho tới lúc đó:

1. Đọc file SQL.
2. Trên VPS chạy đúng lệnh được in ra: `/home/admin/dev/len-dev/chay-sql.sh <tên file>`.
   Dev đã có sẵn thay đổi đó thì thêm `--da-co` trước tên file để chỉ ghi nhận.
3. Ở GitHub bấm **Re-run failed jobs**.

File SQL phải chạy lại được nhiều lần (`IF NOT EXISTS`) và có tên bắt đầu bằng `erp-` hoặc `crm-`.

## Cài đặt (đã làm 23/12/2026)

- VPS: `/home/admin/dev/len-dev/` chứa ba file của `ops/len-dev/`, thư mục `cho-chay/` và danh sách `sql-da-chay`. Sửa `ops/len-dev/` thì phải chép tay lên đó, tự động không tự sửa chính nó.
- Khóa SSH của GitHub trong `authorized_keys` có `restrict,command=…/nhan-dev.sh`: chỉ gửi được bản cho dev, không mở được dòng lệnh.
- GitHub: môi trường `dev` giữ các bí mật `DEV_SSH_*`, chỉ nhánh `Staging` dùng được.
- Thu hồi: xóa dòng `github-actions-dev` trong `authorized_keys`.
