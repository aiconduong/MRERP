# Chép dữ liệu sang CSDL mới (ADR-0143)

Chép nhân sự, Team và cấu hình CRM từ CSDL Django cũ sang CSDL mới của Node. Dữ liệu khác bắt đầu trống; CRM tháng 12 tải lại từ nguồn.

| File | Nội dung |
|---|---|
| `erp-tables.txt` | Bảng ERP chép sang: tài khoản, quyền, nhân sự, Team, Leader |
| `erp-settings-tables.txt` | Cài đặt ERP (vị trí duyệt, ngày lễ, mã chấm công, quà). Chép mặc định (người dùng chốt 07/12/2026); `WITH_ERP_SETTINGS=0` để bỏ |
| `crm-tables.txt` | Cấu hình CRM: token, tài khoản QC, POS, Webcake, danh sách đen, mã Ads, chi phí nhập tay tháng 12 |
| `after-erp.sql` | Mặc định giữ mật khẩu cũ (`PASSWORD_MODE=keep`, người dùng chốt 07/12/2026). Chỉ `PASSWORD_MODE=reset` mới đặt lại, trừ `KEEP_PASSWORD` |
| `after-crm.sql` | Bỏ trỏ tới lượt đọc chiến dịch cũ; chỉ giữ chi phí nhập tay từ 01/12/2026 |
| `copy.sh` | Chạy trên VPS bằng `docker exec`: `pg_dump --data-only` từ nguồn, nạp vào đích, đặt lại sequence, in số dòng |

```bash
SRC_ERP=<container>:<db>:<user> DST_ERP=... SRC_CRM=... DST_CRM=... \
./copy.sh                      # PASSWORD_MODE=keep mặc định
```

- Đích phải là CSDL mới, trống, tạo từ `schema/*.sql`. Script dừng nếu đích có nhân sự hoặc đơn.
- Không ghi vào CSDL nguồn. Chạy trên VPS cần người dùng duyệt.
- Đã kiểm trên PGlite: mọi bảng trong danh sách có trong schema, SQL sau khi chép chạy được.
- 07/12/2026 chạy thật trên nháp (CSDL `mrerp_node`, `mrecrm_node` tạm trong container nháp, chép từ CSDL nháp): exit 0, 45 giây, 46 bảng khớp số dòng (trừ 2 binding worker nháp tạo trong lúc chép), 78/78 mật khẩu đặt lại (lần đó chạy reset); đã xóa CSDL tạm.
