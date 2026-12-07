# Quy ước chuyển Django → Node (ADR-0140)

Tài liệu cho người và agent chuyển một phần backend sang Node. Mục tiêu duy nhất: **hành vi y hệt bản Django đang chạy trên prod**.

## Nguồn

- Mã Python chuẩn là mã **đang chạy trên prod**, lấy từ image. Không dùng `apps/mrerp/backend` hay `apps/mrecrm/backend` trong thư mục làm việc, vì có thể chứa thay đổi chưa deploy.
- Cấu trúc CSDL: `schema/erp.sql` và `schema/crm.sql`, dump từ prod, chỉ cấu trúc, không có dữ liệu. Dữ liệu quyền: `schema/erp-reference.sql`.
- Thông báo lỗi DRF tiếng Việt: `packages/core/src/drf-messages.vi.json`.

## Đặt tên và vị trí

- Mỗi file Python ứng với **một** file TS cùng tên, ví dụ:
  - `crm_domain/sales_amount.py` → `packages/crm/src/domain/sales_amount.ts`;
  - `people_domain/access.py` → `packages/erp/src/people_domain/access.ts`.
- **Hàm, lớp và hằng số giữ đúng tên Python** (snake_case), để agent khác import được trước khi file tồn tại.
  - Tham số giữ đúng thứ tự Python.
  - Tham số keyword-only (sau `*`) gom thành một object ở cuối: `def f(a, *, team=None)` → `f(a, { team })`.
- `views.py` + `urls.py` (+ phần serializer chỉ view đó dùng) → `views.ts`, export `register(app)` khai báo đúng các đường dẫn của `urls.py`. `serializers.py` dùng chung → `serializers.ts`. Module mới phải được thêm vào `modules` trong `packages/<erp|crm>/src/index.ts`.
- Model Django → `interface` cùng tên lớp trong file `models.ts` của app. Bảng là `<app>_<model lowercase>`.
- Choices (`TextChoices`) → hằng `{ value: label }`.
- Test: `<module>.test.ts`, đặt cạnh file. Mỗi test Python giữ tên, viết bằng tiếng Anh như bản gốc.

## Khung có sẵn (không tự làm lại)

- `@mrerp/core`:
  - `createApp`, `app.view(path, {get, post, ...}, opts)`; path viết như Django (`<uuid:uuid>/`);
  - `respond`, `noContent`, `rawResponse`;
  - lỗi `permissionDenied`, `notFound`, `validationError`, `apiError`;
  - field DRF `charField`, `boolField`, `intField`, `uuidField`, `choiceField`, `dateField`, `decimalField`, `listField`;
  - định dạng `drfDateTime` (+07:00, giữ micro giây), `localDate`;
  - phân trang `pageWindow` (DRF PageNumberPagination, 20 dòng);
  - truy vấn `Db.query(sql, params)` và `Db.tx(fn)`;
  - mật khẩu, phiên, CSRF, cache Redis kiểu Django (`DjangoCache`).
- ERP (`packages/erp/src/platform`):
  - `getActorEmployee`, `mustChangePassword`, `audit`, `erp(ctx)` (cấu hình);
  - `startNativeSession`, `actingAdmin`;
  - test: `erpTestApp`, `makeUser`, `makeEmployee`, `makeTeam`, `makeLeader`, `TestClient`.
  - **Module mẫu:** `packages/erp/src/preferences_domain/` (`views.ts`, `tests.test.ts`), làm theo đúng khuôn này.
- CRM (`packages/crm/src/platform`):
  - `sessionBridge`, `rewardsBridge`, `fetchContext`;
  - `ctx.auth` là context ERP;
  - lịch sử: `validate`, `visibleSql`, `window`, `unrestricted`;
  - lỗi CRM luôn là `{"detail": "..."}`;
  - test: `crmTestApp`, `context()`.

## Quy tắc hành vi

1. **JSON y hệt:** cùng khóa, cùng thứ tự khóa, cùng kiểu, cùng định dạng.
   - Ngày giờ dùng `drfDateTime`.
   - Decimal là chuỗi có đúng số chữ số thập phân của cột.
   - UUID là chuỗi thường.
2. **Lỗi y hệt:** cùng mã HTTP, cùng câu chữ (copy từ Python), cùng `code`.
   - ERP: `{code, detail, correlation_id, errors?}`.
   - CRM: `{detail}`.
   - View trả `Response({...}, status=...)` trực tiếp (không qua exception) thì trả đúng body đó bằng `respond`.
3. **Giá trị mặc định của Django không nằm trong CSDL.** Khi INSERT phải tự điền: `uuid` (`randomUUID()`), `created_at`/`updated_at` (`now()`), `version`, JSON mặc định `{}` hoặc `[]`.
4. **Thứ tự sắp xếp:** giữ `Meta.ordering` và `order_by` của Python. Postgres so chuỗi theo collation của CSDL như Django.
5. **Giao dịch:**
   - `transaction.atomic()` → `db.tx(...)`;
   - `select_for_update()` → `FOR UPDATE`.
6. **Quyền:** chuyển nguyên logic: `user.has_perm('app.codename')` → `ctx.user.hasPerm(...)`, phạm vi Team, fail-closed. Không thêm, không bớt.
7. **Tiền và số:** dùng chuỗi hoặc BigInt cho Decimal. **Không** dùng float cho tiền. Làm tròn theo đúng `quantize`/`ROUND_HALF_UP` của Python (Decimal mặc định là ROUND_HALF_EVEN, phải kiểm từng chỗ).
8. **Thời gian:**
   - ERP dùng `TIME_ZONE = Asia/Bangkok`, CRM dùng `Asia/Ho_Chi_Minh`; cả hai là +07:00.
   - `timezone.localdate()` → `localDate()`.
9. **Gọi dịch vụ ngoài** (POS, Webcake, Facebook, Google, Sheet, ERP) dùng đúng URL, header và timeout như Python, và phải thay được trong test. Facebook/BM: **chỉ đọc**.
10. **Không log** số điện thoại, tên khách, token hay mật khẩu.

## Test

- Chuyển **mọi** test Python của phần mình sang Vitest, giữ ý nghĩa và số liệu mong đợi.
- `npx vitest run <đường dẫn>` phải qua; `npx tsc -p .` phải sạch.

## Quy ước chung cho mọi agent (bắt buộc, để các phần khớp nhau)

### Đường dẫn
- Nguồn Python chuẩn (chỉ đọc), `$SRC` = `C:/Users/PC/AppData/Local/Temp/claude/0d741921e45270a2/12417575-3810-475f-9cd1-f001df7fd390/scratchpad/prod-src`:
  - ERP: `$SRC/mrerp-vps_winter-20261204/app/<domain>/...`;
  - CRM: `$SRC/mrecrm-vps_posfix-20261204/app/crm_domain/...` (và `crm_config/`);
  - bộ đọc: `$SRC/mrerp-facebook-reader_tzdata-20261127/reader/`, `$SRC/mrerp-google-ads-reader_sheets-20261202/reader/`.
- Đích:
  - ERP `<domain>/<file>.py` → `packages/erp/src/<domain>/<file>.ts`;
  - CRM `crm_domain/<file>.py` → `packages/crm/src/domain/<file>.ts`;
  - lệnh quản lý `.../management/commands/<x>.py` → `.../management/commands/<x>.ts`, export `async function handle(options)` và `const help`.

### CSDL, cache, cấu hình, giờ: lấy từ runtime, không truyền tham số
- Dùng `currentDb()`, `currentCache()`, `currentConfig()`, `now()`, `httpFetch()`, `enqueue()` từ `@mrerp/core` (`runtime.ts`).
- Không dùng `ctx.db` trong code chuyển: luôn dùng `currentDb()`, để trong `atomic()` mọi truy vấn đi đúng giao dịch.
- `transaction.atomic()` → `await atomic(async () => { ... })`.
- `timezone.now()` → `now()`. Test đóng băng giờ bằng `t.rt.now = () => new Date('...')`.
- Gọi HTTP ra ngoài dùng `httpFetch()`. Test thay bằng `t.rt.fetch = ...`.
- `task.delay(...)` → `await enqueue('crm_domain.tasks.<name>', [args])`.
- Test gọi trực tiếp hàm: `await t.run(() => fn(...))`.

### Hàm
- **Hàm có đụng CSDL, cache, HTTP hay file là `async`.** Hàm thuần (tính toán, regex, hằng) giữ đồng bộ.
- Khi gọi hàm của module khác, **luôn `await`** (vô hại nếu hàm đó đồng bộ).
- Export **mọi** tên cấp module mà Python có, kể cả tên bắt đầu bằng `_` nếu module khác import nó.

### View
- Lớp `class FooView(APIView)` → `export const FooView = defineView({ get, post, ... }, { permissions, auth, authenticate })`.
- Hàm view `@api_view` → `defineView` tương tự.
- `urls.py` → `urls.ts` export `register(app[, config])` gọi `app.mount('<đường dẫn Django>', FooView)` đúng thứ tự `urls.py`.
- ERP: mỗi domain có `urls.ts`. CRM: một `packages/crm/src/domain/urls.ts`.
- Không sửa `packages/*/src/index.ts`; agent tích hợp sẽ thêm.

### Model
- `models.py` → `models.ts`: interface đúng tên lớp, cột như bảng trong `schema/*.sql`; hằng choices; hàm `save()`/`clean()` có logic → hàm riêng cùng tên (`Foo_save(obj)`).
- Truy vấn ORM → SQL tay qua `currentDb().query(sql, params)`; giữ `order_by`, `distinct`, `select_for_update` (`FOR UPDATE`).

### Thư viện có sẵn (không cài thêm)
`decimal.js` (Decimal, đặt `rounding` đúng như Python), `exceljs` (openpyxl), `jszip` (zipfile), `node:crypto` (hashlib, hmac, cryptography, JWT EdDSA), `ioredis`, `bullmq`. Nếu thật sự cần gói khác: ghi vào `TODO-PORT.md`, không chạy `npm install`.

### Không làm được ngay
Nếu một chỗ phụ thuộc module chưa có, cứ import theo quy ước tên; nếu không biết chữ ký, đọc file Python của module đó. Ghi mọi chỗ chưa xong hoặc còn nghi ngờ vào `TODO-PORT.md` (một dòng: file, việc còn thiếu).
