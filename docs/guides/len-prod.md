# Tự động đưa main lên mrecom.vn

Gộp pull request vào `main` → **Kiểm tra** xanh → web thật tự đổi. Gộp chính là đồng ý đưa lên, không có bước duyệt nào nữa.
Xem ở GitHub, tab **Actions**, mục **Lên web thật**. Bản mới hỏng thì web tự về bản cũ.

Cách tạo release: [.claude/CLAUDE.md](../../.claude/CLAUDE.md) mục 2.

## Cái gì được đổi

| Nhóm | Khi nào | Dịch vụ, luôn cùng một image |
|---|---|---|
| `erp` | đổi `packages/erp`, `packages/core`, `services/erp-api`, `services/workers` | máy chủ, worker, beat |
| `crm` | đổi `packages/crm`, `packages/core`, `services/crm-api`, `services/workers` | máy chủ và bảy việc chạy nền |
| `frontend` | đổi `apps/mrerp/frontend` | giao diện |

Mỗi nhóm nhớ riêng commit đang chạy. Chỉ đổi tài liệu hoặc test thì web thật giữ nguyên.

## Quay lại bản trước

Actions → **Lên web thật** → **Run workflow** → chọn `lui`. Chỉ về được một bản, chỉ đưa mã về, không hoàn lại dữ liệu đã ghi.
Xong phải `git revert` commit lỗi rồi đưa vào `main`, không thì lần gộp sau lỗi lại lên. Chọn `ban` để xem đang chạy commit nào.

## Khi báo `DỪNG`

Web thật chưa đổi gì, trừ khi dòng báo nói đã về bản cũ.

| Báo | Làm gì |
|---|---|
| Thay đổi bảng dữ liệu chưa chạy | Đọc file SQL, quản trị chạy đúng lệnh được in ra (tự sao lưu trước), rồi bấm **Re-run failed jobs** |
| Mã bộ đọc đổi | Quản trị đưa bộ đọc lên bằng tay, rồi `ghi-nhan.sh reader <commit>` |
| Có người đổi bản bằng tay | Kiểm bản đó có trong `main` không, rồi `ghi-nhan.sh <nhóm> <commit>` |
| Cấu hình compose đã khác | Có người sửa file compose hoặc `deploy.env` mà chưa áp. Quản trị xem lại |
| Không về được bản cũ | Gọi quản trị ngay |

Không sửa script để vượt qua phép chặn.

## Dành cho quản trị

Trên máy chủ, thư mục `/home/admin/prod/len-prod/` chứa các file của `ops/len-prod/`. Sửa trong repo thì phải chép tay lên, tự động không tự sửa chính nó.

- `./ghi-nhan.sh <erp|crm|frontend|reader> <commit>`: ghi bản đang chạy. Cả nhóm phải cùng một image.
- `./chay-sql.sh <file>`: sao lưu vào `sao-luu/`, chạy, ghi nhận. `--da-co` khi web thật đã có sẵn thay đổi đó.
- `nhat-ky.log`: ai đưa gì lên, lúc nào. `xuat.log`: toàn bộ chữ in ra.
- Không đổi bản web thật bằng tay nữa. Buộc phải làm thì ghi nhận lại ngay.

**Khóa.** GitHub giữ `PROD_SSH_KEY`, `PROD_SSH_HOST`, `PROD_SSH_PORT`, `PROD_SSH_KNOWN_HOSTS` trong môi trường `production`, chỉ nhánh `main` dùng được. Trong `authorized_keys`, khóa đó có `restrict,command="…/nhan-prod.sh"` nên chỉ gọi được ba lệnh `ban`, `len`, `lui`. Thu hồi: xóa dòng `github-actions-prod`.

**Test:** `node --test ops/len-prod/len-prod.test.mjs`, dùng docker giả.
