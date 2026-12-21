# Đưa cập nhật lên mrecom.vn

Người đọc làm theo phần A. Claude Code làm theo phần B.

## A. Dành cho bạn

### Cài một lần

1. Mở Claude Code trong thư mục MRERP, dán câu này:

   > Đọc docs/guides/len-prod.md, phần B, rồi cài SSH cho tôi.

2. Claude đưa bạn **một dòng** bắt đầu bằng `ssh-ed25519`. Gửi dòng đó cho chủ dự án.
   Không gửi file nào khác trong thư mục `.ssh`.
3. Chủ dự án báo đã cấp quyền thì nói với Claude: **"Kiểm kết nối prod"**.

### Mỗi lần cập nhật

1. Nhờ Claude sửa và xem thử trên máy mình.
2. Ưng rồi thì nói: **"Đưa lên prod"**.
3. Thấy chữ `XONG` thì mở mrecom.vn, tải lại trang và kiểm phần vừa sửa.

Có lỗi thì nói ngay: **"Quay lại bản trước"**.

### Phải nhờ chủ dự án

- Thêm hoặc đổi bảng dữ liệu, thêm thư viện.
- Việc chạy nền: đồng bộ đơn, đọc Facebook, Google, Shopee, tính sẵn báo cáo.
- Lệnh báo `DỪNG: prod đang chạy mã chưa có trên GitHub`.

## B. Dành cho Claude Code

Nói tiếng Việt, ngắn. Đọc `AGENTS.md` trước khi sửa mã.

### Cài SSH (Windows, PowerShell)

1. Kiểm `git --version`, `node --version` (từ 24), `ssh -V`. Thiếu thì hướng dẫn người dùng cài.
2. Tạo khóa riêng. Đã có file `mrerp_prod` thì dùng lại, không ghi đè:

   ```powershell
   New-Item -ItemType Directory -Force "$HOME\.ssh" | Out-Null
   if (-not (Test-Path "$HOME\.ssh\mrerp_prod")) { cmd /c "ssh-keygen -q -t ed25519 -N """" -C mrerp-prod -f ""$HOME\.ssh\mrerp_prod""" }
   ```

3. Thêm vào cuối `~/.ssh/config` nếu chưa có `Host mrerp-prod`, giữ nguyên phần đang có, lưu UTF-8 không BOM:

   ```
   Host mrerp-prod
     HostName 103.82.23.228
     Port 24700
     User admin
     IdentityFile ~/.ssh/mrerp_prod
     IdentitiesOnly yes
   ```

4. Thêm dòng nhận diện máy chủ vào `~/.ssh/known_hosts` nếu chưa có (UTF-8 không BOM):

   ```
   [103.82.23.228]:24700 ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIExMB3E4KoG24UkuVMJITIYu9Sn7cayA0GKQjgX8yQsb
   ```

5. Đưa người dùng nội dung `~/.ssh/mrerp_prod.pub` để gửi chủ dự án. Không đọc hay in file `mrerp_prod` (khóa bí mật).

Khi người dùng nói "Kiểm kết nối prod": chạy `ssh -o BatchMode=yes mrerp-prod ban`. Ra `commit=…` và `khop=co` là xong.
Báo `Host key verification failed` thì dừng và hỏi chủ dự án, không tắt phép kiểm này.

Khóa này chỉ chạy được ba lệnh `ban`, `len`, `lui`, không vào được máy chủ. `Permission denied` nghĩa là chưa được cấp quyền.

### Khi người dùng nói "Đưa lên prod"

1. `git pull` nhánh chính (`main`) trước, gộp nếu có thay đổi mới.
2. Chạy test của phần vừa sửa. Test hỏng thì sửa, không đưa lên.
3. Commit đúng các file của việc này, không commit khóa, mật khẩu hay dữ liệu thật. `git push`.
4. `node scripts/len-prod.mjs`. Lệnh tự kiểm, dựng, đổi bản và quay lui nếu bản mới hỏng.
5. Có `XONG` mới được báo là đã lên. Báo người dùng phần nào đã đổi.

Chỉ xem trước: `node scripts/len-prod.mjs --xem`. Quay lại bản trước: `node scripts/len-prod.mjs --lui`,
rồi `git revert` commit lỗi và push, để lần sau không đưa lỗi lên lại.

### Khi gặp `DỪNG`

Đọc lý do và sửa đúng lý do đó. Không sửa `scripts/len-prod.mjs` hay `ops/len-prod/` để vượt qua, không `push --force`.
Các trường hợp ở mục "Phải nhờ chủ dự án" thì dừng và báo người dùng.

## C. Dành cho chủ dự án

Cấp quyền: thêm một dòng vào `~/.ssh/authorized_keys` của `admin` trên VPS, thay `MRExxx` và phần khóa:

```
restrict,command="/home/admin/prod/len-prod/nhan.sh MRExxx" ssh-ed25519 AAAA… mrerp-prod
```

Thu quyền: xóa dòng đó. Ai đưa gì lên, lúc nào: `/home/admin/prod/len-prod/nhat-ky.log`.

Người được cấp đổi được mã chạy trên prod, tức là chạm được dữ liệu nhân sự và CRM qua mã đó. Chỉ cấp cho người tin tưởng.
