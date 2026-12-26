# CLAUDE.md — Hướng dẫn cho Claude Code trong repo MRERP

@AGENTS.md

File này nói **làm thế nào**: luồng làm việc, mã nằm ở đâu, lệnh, cách đưa lên web. `AGENTS.md` (được nạp ở dòng trên) nói **được làm gì**: phạm vi, ranh giới dữ liệu, các quyết định đã duyệt. Riêng về nhánh và phát hành, file này là nguồn chính.

Đây là file chung của cả team. Ghi chú riêng của từng máy để ở `CLAUDE.local.md` (git bỏ qua); khác với file này thì theo file này.

Tài liệu: chỉ đọc file cần cho việc đang làm, tra ở [docs/README.md](docs/README.md). Không đọc cả thư mục `docs`.

## 1. Quy tắc quan trọng nhất

Ba người cùng làm trên repo này, mỗi người có thể chạy nhiều phiên Claude cùng lúc.

1. **GitHub là bản gốc.** Mã chưa có trên GitHub thì không được đưa lên dev hay production.
2. **Production chỉ dựng từ `main`**, dev chỉ dựng từ `Staging`. Không dựng từ mã trên máy cá nhân.
3. **Không làm tắt bước.** Mọi thay đổi đi đúng luồng ở mục 2, kể cả sửa gấp.
4. **Gộp pull request vào `main` là đồng ý đưa lên web thật**: `main` xanh là tự lên, không hỏi lại. Claude chỉ gộp vào `main` khi người dùng nói rõ là đưa lên, từng lần một.
5. Repo này **công khai**. Không commit mật khẩu, khóa, token, dữ liệu thật của nhân sự hay khách hàng, kể cả trong test, ảnh chụp và tài liệu.

## 2. Luồng làm việc

```text
nhánh task ──PR (kiểm nhẹ)──► Staging ──tự động──► dev.mrecom.vn
                                 │   (test đầy đủ chạy sau khi gộp, không chặn)
                                 └── release/… ──PR (kiểm đủ)──► main ──tự động──► mrecom.vn
```

| Bước | Làm gì | Qua bước khi |
|---|---|---|
| 1. Nhánh task | Tách từ `main` mới nhất. Mỗi việc một nhánh | Mã xong, đã commit |
| 2. Test ở máy | Chạy lệnh ở mục 5 cho phần đã sửa | Không có lỗi mới |
| 3. Vào `Staging` | Gộp `Staging` mới nhất vào nhánh task, mở pull request vào `Staging` | Xanh ở **Đạt vào Staging** (khoảng 1 phút), đã gộp |
| 4. Lên dev | GitHub tự đưa ngay lên `dev.mrecom.vn` ([hướng dẫn](docs/guides/len-dev.md)), người dùng xem thử. Có file SQL mới thì phải chạy tay trên dev trước | Người dùng nói được |
| 5. Vào `main` | Chụp `Staging` thành nhánh `release/…`, mở pull request vào `main` | Xanh ở **Đạt để gộp**, đã gộp |
| 6. Lên production | **Kiểm tra** trên `main` xanh là GitHub tự đưa lên `mrecom.vn`. Có SQL thì phải chạy trước | **Lên web thật** báo `XONG`, đã kiểm phần vừa sửa |

Tạo release, ai cũng làm được:

```bash
git fetch origin
git branch release/YYYYMMDD-ten origin/Staging
git push origin release/YYYYMMDD-ten
gh pr create --base main --head release/YYYYMMDD-ten --fill
gh pr merge release/YYYYMMDD-ten --auto --merge
```

**Chỉ đổi tài liệu:** bỏ qua bước 4 và bước 6, các bước còn lại giữ nguyên.

**Cần sửa ở bước 4:** sửa trên nhánh task, test lại, gộp lại vào `Staging`. Không sửa thẳng trên `Staging`, `main` hay máy chủ.

**`Staging` là chỗ chung.** Đã vào `Staging` là sẽ lên web: mỗi release lấy **hết**, không chọn lọc.
- Chỉ gộp vào `Staging` việc đã sẵn sàng lên web. Việc chưa muốn lên thì để ở nhánh task.
- Test đầy đủ chạy sau khi gộp. `Staging` đỏ thì người gây ra sửa ngay; chưa sửa được thì `git revert` việc đó.
- Nhánh `release/…` là bản chụp: `Staging` có thêm việc mới cũng không đổi release đang chờ.
- Không gộp nhánh task thẳng vào `main`.

**Sửa gấp:** vẫn đi đủ sáu bước, chỉ làm nhỏ và nhanh. Production đang hỏng thì quay về bản trước (mục 7), rồi mới sửa.

### Các nhánh

| Nhánh | Vai trò |
|---|---|
| `main` | Mã đã duyệt, nguồn duy nhất của production |
| `Staging` | Mã đang xem thử trên dev. Viết hoa chữ S |
| `prod` | Chỉ là dấu mốc: commit gần nhất đã lên web thật, GitHub tự dời. Không làm việc trên nhánh này |
| `feat/…`, `fix/…`, `docs/…`, `chore/…` | Nhánh task, chữ thường, gạch ngang, không dấu |

Không `git push --force` lên `main`, `Staging`, `prod`. Không xóa nhánh của người khác.

### Bắt đầu một việc

```powershell
git fetch origin
git switch -c feat/ten-viec origin/main
```

Nhiều phiên cùng máy thì mỗi phiên dùng một worktree riêng (`git worktree add ../MRERP-ten-viec -b feat/ten-viec origin/main`). Tên remote ở mỗi máy có thể khác: xem `git remote -v`, remote đúng là `aiconduong/MRERP`.

### Kiểm đồng bộ trước khi đưa lên

```powershell
git fetch origin
git status --short
git log --oneline origin/main..origin/Staging
git log --oneline origin/Staging..origin/main
```

- `git status` có dòng nào: còn mã chưa commit, dừng.
- Lệnh thứ tư có dòng nào ngoài commit gộp: `main` có mã mà `Staging` chưa có. Gộp `main` vào `Staging` trước.
- Bản đang chạy trên web không tìm thấy trong lịch sử `main`: có người đưa lên bằng cách khác. **Dừng và hỏi**, không ghi đè.

## 3. Hệ thống gồm những gì

| Phần | Thư mục | Công nghệ |
|---|---|---|
| Giao diện ERP + CRM | `apps/mrerp/frontend` | React 19, Vite, TypeScript, Tailwind |
| Máy chủ ERP | `apps/node-backend/packages/erp`, `services/erp-api` | Node 24, TypeScript chạy bằng tsx, Fastify |
| Máy chủ CRM | `apps/node-backend/packages/crm`, `services/crm-api` | Như trên |
| Phần dùng chung | `apps/node-backend/packages/core` | Kết nối dữ liệu, phiên đăng nhập, quyền, bộ nhớ tạm |
| Việc chạy nền | `apps/node-backend/services/workers` | BullMQ, Redis |
| Bộ đọc quảng cáo và sàn | `apps/node-backend/services/*-reader` | Facebook, Google Ads, Shopee, chỉ đọc |
| Bảng dữ liệu | `apps/node-backend/schema` | PostgreSQL 16, file SQL chạy tay |
| Tài liệu, quyết định | `docs`, `docs/decisions` | Markdown |

- ERP và CRM có hai cơ sở dữ liệu riêng. Không bên nào đọc hay sửa thẳng dữ liệu của bên kia.
- Django đã bỏ khỏi repo ([quyết định](docs/decisions/20261226-bo-django.md)). Chú thích trong mã nhắc file `.py` là chỉ tới bản cũ trong lịch sử git.
- Mỗi module ERP là một thư mục `*_domain` trong `packages/erp/src`, thường có `urls.ts` (đường dẫn), `views.ts` (xử lý) và file `*.test.ts`. Giao diện tương ứng nằm trong `apps/mrerp/frontend/src/<module>`.

## 4. Viết mã

- Trả lời và viết chữ trên màn hình bằng **tiếng Việt**, ngắn, dễ hiểu. Màn hình chỉ có số và nhãn, không viết đoạn giải thích.
- Theo cách viết sẵn có của module đang sửa. Chỉ sửa phần thuộc việc đang làm.
- Quyền phải chặn ở máy chủ. Ẩn nút trên giao diện không phải là chặn quyền. Đường dẫn nhạy cảm cần test đủ: được phép, thiếu quyền, ngoài phạm vi, tài khoản đã khóa.
- Màu, cỡ chữ, khoảng cách theo [DESIGN.md](DESIGN.md).
- Đổi giao diện: gửi người dùng xem trước (ảnh hoặc một file HTML), được duyệt rồi mới làm bước tiếp.
- Ảnh người dùng gửi có thể là ERP hoặc một app khác trông giống. Không chắc là app nào thì hỏi.

### Quyết định (ADR)

Đổi nghiệp vụ, quyền, dữ liệu hay kiến trúc thì thêm đúng một file `docs/decisions/YYYYMMDD-ten-viec.md`. Không lấy số thứ tự, không thêm dòng vào `AGENTS.md` hay `docs/decisions/README.md` (AGENTS.md mục 8).

### Đổi bảng dữ liệu

- Thêm một file mới trong `apps/node-backend/schema` (`erp-….sql` hoặc `crm-….sql`). Không sửa file đã chạy trên production.
- Viết để chạy lại được nhiều lần: `CREATE TABLE IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`.
- Bản mã đang chạy phải vẫn chạy được sau khi thêm bảng. Xóa hay đổi tên cột thì tách thành lần phát hành sau.
- Ghi tên file SQL và thứ tự chạy trong pull request. Quên chạy SQL thì máy chủ mới sẽ lỗi.

## 5. Lệnh ở máy

Cần Node 24 trở lên. Cài thư viện một lần: `npm ci --prefix apps/node-backend` và `npm ci --prefix apps/mrerp/frontend`.

**Máy chủ** (chạy trong `apps/node-backend`):

```powershell
npx vitest run packages/erp/src/leave_domain
npx tsc --noEmit -p .
```

Test dùng PostgreSQL giả lập trong bộ nhớ (pglite), không cần bật cơ sở dữ liệu. Thay `leave_domain` bằng module đã sửa; đổi phần `core` thì chạy cả `packages/erp` và `packages/crm`. Kiểm kiểu mất khoảng một phút và phải chạy với `-p .` ở `apps/node-backend`; chỉ vào từng gói thì không kiểm gì cả.

**Giao diện** (chạy trong `apps/mrerp/frontend`):

```powershell
npm run lint
npm run build
npx vite preview --port 4192 --host 127.0.0.1
```

Bấm thử tự động, khi trang ở lệnh cuối đang mở:

```powershell
$env:E2E_BASE_URL='http://127.0.0.1:4192'; npx playwright test e2e/task-steps.spec.ts
```

- Chỉ kiểm kiểu thì dùng `npx tsc -b`. Riêng ở thư mục giao diện, `tsc -p .` không kiểm gì cả.
- `npm run build` gồm cả kiểm kiểu và phải chạy hết không lỗi.

**Tài liệu:** `python scripts/check_docs.py` và `git diff --check` trước mỗi commit.

### Kiểm tra tự động trên GitHub

- Pull request vào `Staging`: kiểm tài liệu, kiểm kiểu máy chủ, dựng giao diện. Phải xanh ở mục **Đạt vào Staging**.
- Sau khi gộp vào `Staging`: chạy thêm toàn bộ test máy chủ và bấm thử màn hình, xem ở **Kết quả sau khi gộp**.
- Pull request vào `main`: chạy đủ. Phải xanh ở mục **Đạt để gộp**.

- Bài bấm thử mới tự được chạy. Viết bài thử với API giả lập (`page.route`), không cần máy chủ thật.
- `apps/mrerp/frontend/e2e/chua-chay-tren-ci.txt` là danh sách bài cũ chưa chạy được. Sửa được bài nào thì xóa dòng đó; không thêm bài vào để né lỗi.

Chỉ báo "xong" khi đã chạy lệnh và thấy kết quả. Test nào hỏng hay chưa chạy thì nói rõ.

## 6. Commit và pull request

- Commit: `feat(erp): …`, `fix(crm): …`, `docs: …`. Mỗi commit một mục đích.
- Chỉ `git add` đúng file của việc mình làm. File lạ trong thư mục có thể của phiên khác: để nguyên, không xóa, không commit hộ.
- Pull request ghi: đổi gì, đã test gì, có SQL không, ảnh nếu đổi giao diện.
- Xung đột thì giữ phần của cả hai bên. Không hiểu phần của người kia thì hỏi.

## 7. Đưa lên máy chủ

GitHub tự đưa lên: `Staging` lên dev ([hướng dẫn](docs/guides/len-dev.md)), `main` xanh thì lên web thật ([hướng dẫn](docs/guides/len-prod.md)). Không đổi bản bằng tay.

1. Có SQL mới: chạy trên web thật **trước** khi gộp vào `main`, không thì lượt đưa lên sẽ `DỪNG` cho tới khi chạy. Bản mã cũ phải vẫn chạy được sau khi thêm bảng.
2. Gộp xong: chờ **Lên web thật** báo `XONG`, mở web kiểm phần vừa sửa.
3. Hỏng mà không tự về bản cũ: Actions → **Lên web thật** → `lui`, rồi `git revert` commit lỗi. Không hoàn lại được dữ liệu đã ghi.
4. Đổi bộ đọc Facebook, Google Ads, Shopee: quản trị đưa lên bằng tay rồi ghi nhận.

- **Dev** có thể chứa dữ liệu chép từ production, tức là dữ liệu thật. Không đưa ra ngoài, không gửi link công khai.
- Dev và production chạy chung một máy chủ: không chạy việc nặng, không dừng dịch vụ mình không bật.
- Không chép địa chỉ máy chủ, khóa hay mật khẩu vào repo.

## 8. Không tự ý làm

- Sửa hay xóa dữ liệu production, chạy lệnh tính lại số liệu khi chưa được duyệt.
- Thêm, sửa, xóa bất cứ thứ gì trên tài khoản quảng cáo, POS, Shopee, Webcake. Các kết nối đó chỉ đọc.
- Bấm duyệt đơn, gửi tin hay đăng bài bằng tài khoản thật để thử.
- Hạ quyền kiểm tra, tắt test hay bỏ bước bảo mật cho qua.
