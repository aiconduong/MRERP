# Thiết kế: Trang Quản trị hệ thống và Ma trận phân quyền (ERP mrecom.vn)

- Ngày: 16/12/2026
- Trạng thái: chờ người dùng duyệt bản cuối
- ADR đi kèm sau khi duyệt: ADR-0161 (chưa viết)

## 1. Mục đích

Người dùng (16/12/2026): "làm thêm admin panel dựa trên work.mrecom.vn nhưng làm thêm ma trận phân quyền (tất cả chức danh vị trí + các quyền hạn của hệ thống)". Người dùng chọn: "Sửa được, đổi thật" và "Cách 1: ô tích".

Hiện nay muốn biết ai làm được gì, hoặc muốn đổi quyền, đều phải nhờ sửa mã hoặc đổi "access bundle" từng người. Mục tiêu là có một bảng duy nhất: nhìn là biết mỗi vị trí làm được gì, bấm ô là đổi quyền thật, có ghi nhật ký.

## 2. Mục tiêu, không làm, thất bại

**Mục tiêu**
- Có trang "Quản trị hệ thống" theo bố cục admin của work.mrecom.vn, gồm Tổng quan, Ma trận phân quyền và Nhật ký thay đổi.
- Ma trận: cột là vai trò (cấp bậc và chức danh), hàng là quyền có ý nghĩa nghiệp vụ, xếp theo module. Bấm ô thì quyền đổi thật, máy chủ kiểm.
- Quyền của mỗi người = vai trò cấp bậc + vai trò chức danh + vai trò kiêm nhiệm (nếu có).
- Đổi cấp bậc hoặc chức danh trong hồ sơ thì quyền đổi theo, không cần thao tác thêm.

**Không làm (đợt này)**
- Không đổi phạm vi dữ liệu theo Team. Leader vẫn chỉ thấy Team mình lãnh đạo qua bảng lãnh đạo Team, như ADR-0084.
- Không đổi luồng duyệt của Yêu cầu chính thức. Vị trí phê duyệt (Kế toán trưởng, Thủ quỹ…) vẫn ở Cài đặt Yêu cầu.
- Không đổi quyền CRM ở đợt 1.
- Không chọn Identity Provider và không đổi cách đăng nhập.

**Coi là thất bại dù chạy được**
- Có người mất quyền đang dùng mà người dùng không biết trước.
- Có thể tự khóa hệ thống: không còn ai quản lý được phân quyền.
- Giao diện ẩn nút nhưng máy chủ vẫn cho làm, hoặc ngược lại.
- Bảng đầy quyền kỹ thuật vô nghĩa (thêm, sửa, xóa từng bảng dữ liệu) khiến không đọc được.

## 3. Hiện trạng (đọc trên prod 16/12/2026, chỉ đọc)

- **Kiểm quyền:** ERP dùng quyền kiểu Django. Mỗi request nạp lại quyền của người dùng từ `auth_group_permissions` và `auth_user_user_permissions` (`core/src/django/auth.ts` `loadPermissions`), nên đổi quyền có hiệu lực ngay ở request sau.
- **Nhóm quyền:** có 4 nhóm `People Staff` (19 quyền), `People Leader` (41), `People HR` (56), `People CEO` (69). Nhóm `Local Debug Personas` có 0 quyền.
- **Thành viên nhóm** (người đang làm): Staff 67 người (gồm 8 Đội trưởng), Leader 5, HR 3 người HCNS + 1 CEO, CEO 2. Quyền cấp riêng có 308 dòng nhưng chỉ thuộc 2 tài khoản quản trị.
- **Danh mục quyền:** khoảng 350 dòng `auth_permission`. Phần lớn là quyền mặc định add/change/delete/view của từng bảng, chỉ một phần là quyền nghiệp vụ (ví dụ `people_domain.view_hr_detail`, `people_domain.manage_people_access`).
- **Chức danh** (`people_domain/job_titles.ts`) không mang quyền. Người đang làm: Ads Facebook 31, Test 18, Ads Google 11, trống 9, Kế toán 4, Vận hành 3, HCNS 3, Ads Shopee 2, Ads TikTok 2, Mua hàng 2, Sale 1, Quản trị hệ thống 1.
- **Cấp bậc:** staff 72, captain 8, leader 5, ceo 2.
- **Màn "Quản trị" cũ** (`frontend/.tree-build/src/admin/AdminWorkspace.tsx`, API `people/access/` và `people/access/bundle/`): mỗi người một ô chọn bundle Staff/Leader/HR/CEO, kèm nhật ký. Chọn bundle `leader` thì nâng cả cấp bậc (`admin_services.ts` `set_access_bundle`).
- **Module không dùng quyền mà ghi cứng theo cấp bậc hoặc tài khoản quản trị:** Lịch, Quản lý Task, Chấm công, Tài liệu mới, Ghi chú (ví dụ: admin Lịch là CEO và HR, admin Task chỉ CEO, ADR-0145). CRM có cách cấp quyền riêng.
- **Admin của work.mrecom.vn** (bản trên VPS `/home/admin/mrecom-build-today-20261215/frontend/src/pages/admin`): Tổng quan (số nhân viên, tài khoản, phòng ban, tính năng tắt, đăng nhập gần đây), Tính năng (bật/tắt theo phòng ban), Quản lý Role (chỉ tên và màu, không có ma trận), Audit Log.

## 4. Các cách đã cân nhắc

1. **Ô tích, cột là vai trò (đã chọn).** Mỗi vai trò là một nhóm quyền. Người dùng nhận nhóm theo cấp bậc và chức danh. Tận dụng cơ chế kiểm quyền đang chạy, nên ô đổi là có hiệu lực ngay ở các module dùng quyền. Đánh đổi: "Team mình" và "toàn công ty" là hai hàng riêng.
2. **Ô 3 mức (Không / Team mình / Toàn công ty).** Bảng gọn hơn nhưng phải viết lại lớp kiểm quyền ở mọi module. Rủi ro cao và lâu. Không chọn.
3. **Gán quyền cho từng người.** 87 người × khoảng 70 quyền là quá nhiều, và đi ngược ý bảng theo chức danh. Bỏ. Chỉ giữ "vai trò kiêm nhiệm" cho ngoại lệ.

## 5. Thiết kế

### 5.1 Ai vào được

- Menu "Quản trị hệ thống" thay cho mục "Quản trị" cũ, dùng quyền `people_domain.view_people_admin_panel` (đã có).
- Sửa ma trận cần `people_domain.manage_people_access` (đã có).
- Ban đầu chỉ vai trò CEO và vai trò "Quản trị hệ thống" có hai quyền này. Tài khoản superuser luôn có mọi quyền, như hiện nay.
- Mọi endpoint mới đều fail-closed ở máy chủ.

### 5.2 Vai trò (cột)

- **Bảng mới `people_domain_role`:** khóa, tên hiển thị, loại (`rank` hoặc `title`), giá trị khớp (mã cấp bậc hoặc tên chức danh), `group_id` (một `auth_group` riêng cho mỗi vai trò), thứ tự, `version`.
- **Gieo dữ liệu ban đầu**, không ghi cứng trong mã kiểm quyền:
  - Cấp bậc: Nhân viên (`staff`), Đội trưởng (`captain`), Leader (`leader`), CEO (`ceo`).
  - Chức danh: mỗi chức danh trong `job_titles.ts` và chức danh "Quản trị hệ thống".
- **Quyền ban đầu của mỗi cột:**
  - Nhân viên và Đội trưởng = quyền của `People Staff`.
  - Leader = `People Leader`.
  - CEO = `People CEO`.
  - HCNS = phần `People HR` mà `People Staff` không có. Người HCNS có cấp bậc Nhân viên nên tổng vẫn bằng HR như cũ.
  - Các chức danh khác bắt đầu trống.
  - Quản trị hệ thống = giống cột CEO ở hai quyền "Xem trang quản trị" và "Quản lý phân quyền", còn lại trống. 2 tài khoản quản trị là superuser (đã kiểm prod 16/12), nên 307 quyền cấp riêng của một tài khoản không có tác dụng; không gieo cột từ đó.
- **Chức danh mới thêm vào danh mục** sẽ tự có cột trống.

### 5.3 Quyền của một người

- Nhóm của tài khoản = nhóm của vai trò cấp bậc + nhóm của vai trò chức danh + nhóm của các vai trò kiêm nhiệm.
- **Đồng bộ:** khi tạo hoặc sửa hồ sơ (cấp bậc, chức danh, trạng thái), khi đổi vai trò kiêm nhiệm, và qua lệnh `sync_role_groups` (có chạy thử).
- Người Tạm nghỉ hoặc Nghỉ việc vẫn không đăng nhập được như hiện nay; không cần đổi gì thêm.
- **Vai trò kiêm nhiệm:** bảng mới `people_domain_roleassignment` (nhân sự, vai trò). Dùng cho ngoại lệ, ví dụ CEO kiêm HCNS. Sửa ở tab Ma trận (danh sách người theo cột), cần `manage_people_access`. Không được tự cấp cho chính mình.
- **Superuser** luôn có mọi quyền, không theo ma trận và không tính trong luật chống tự khóa (luật chỉ đếm người đang làm, không phải superuser).
- **Quyền cấp riêng** (`auth_user_user_permissions`): chỉ 3 tài khoản có (2 superuser, 1 người Vận hành có 1 quyền). `adopt_role_matrix` liệt kê từng dòng; người dùng chọn chuyển thành kiêm nhiệm/bật ô, rồi lệnh xóa quyền cấp riêng của người không phải superuser (có sao lưu).
- **"Quản trị hệ thống"** không phải chức danh gán được trong hồ sơ (`job_title_options` không có), nên làm thành vai trò loại `extra`, chỉ gán bằng kiêm nhiệm.
- **Chỗ mã kiểm thẳng tên nhóm cũ** (đọc 16/12): `leave_domain/routing.ts` (HCNS theo dõi đơn nghỉ), `people_domain/attendance_access.ts` (mã chấm công, nhập Excel), `clock_domain/views.ts` (người nhận báo duyệt chấm công) kiểm `People HR`; tạo tài khoản ở `identity_domain/accounts.ts`, `people_domain/services.ts`, `handover_services.ts`, `account_services.ts` gán cứng `People Staff`. Đợt 1 đổi các chỗ này (quyết định của người làm thiết kế):
  - Ba chỗ kiểm `People HR` đổi sang kiểm quyền mới `people_domain.hr_operations` ("Nghiệp vụ HCNS: theo dõi đơn nghỉ, mã chấm công, nhận báo chấm công"), gieo vào cột HCNS. Hành vi giữ nguyên; có test cũ và mới.
  - Tạo tài khoản gọi đồng bộ vai trò thay vì gán `People Staff`.
  - Nhờ vậy gỡ được người khỏi nhóm cũ khi chuyển, và tắt ô trên ma trận có tác dụng thật.
- **Quyền kéo theo phạm vi hoặc quyền admin module khác** (ví dụ `view_hr_detail` vừa cho thấy toàn công ty ở Nhân sự vừa là admin Lịch và Tài liệu; `change_employee` sửa mọi hồ sơ): đánh dấu nhạy cảm và hiện dòng "Kèm theo: …" ngay dưới tên quyền, hộp xác nhận nêu rõ tác dụng phụ. Không tách quyền ở đợt 1; tách ở đợt 2 khi chuyển Lịch/Tài liệu.
- **Đổi chức danh hoặc cấp bậc khi việc đó cấp thêm quyền nhạy cảm** (người dùng 16/12/2026: "CEO, Quản trị và HR"):
  - Quyền mới `people_domain.assign_sensitive_role` ("Đưa người vào vai trò có quyền nhạy cảm"), gieo vào cột CEO, Quản trị hệ thống và HCNS. Là một hàng của ma trận, không ghi cứng tên vai trò trong mã.
  - Khi lưu hồ sơ, máy chủ so quyền trước và sau của người đó. Nếu thêm bất kỳ quyền nhạy cảm nào thì người sửa phải có `assign_sensitive_role`, nếu không trả 403 "Cần CEO, Quản trị hoặc HR". Leader vẫn đổi chức danh thường trong Team.
  - Nâng cấp bậc lên Leader hoặc CEO làm ngay trong hồ sơ, cùng luật trên (thay cho đường cũ qua bundle).
  - Không ai tự đổi chức danh, cấp bậc hay kiêm nhiệm của chính mình nếu việc đó thêm quyền.
  - Test: HR được, Leader bị chặn, tự nâng mình bị chặn, đổi chức danh không thêm quyền nhạy cảm thì Leader vẫn được.
- Ô chọn bundle từng người ở màn cũ bị bỏ. API `people/access/bundle/` trả 410 với thông báo dùng Ma trận.
- Nhóm cũ `People Staff/Leader/HR/CEO` giữ nguyên trong cơ sở dữ liệu cho tới khi chuyển xong và người dùng duyệt xóa.

### 5.4 Hàng quyền (danh mục)

- **File danh mục `people_domain/permission_catalog.ts`:** mỗi dòng gồm module, mã quyền (`app_label.codename`), tên tiếng Việt, mô tả một câu, cờ "nhạy cảm".
- **Các module:** Nhân sự, Tài khoản, Nghỉ & Công, Yêu cầu, Đổi thưởng & Sao, Đánh giá, Tuyển dụng, Bảng tin, Tài liệu (cũ), Quản trị.
- Chỉ dòng có trong danh mục mới hiện và sửa được. Quyền ngoài danh mục giữ nguyên trong nhóm, không hiện. Màn có dòng phụ "N quyền kỹ thuật không hiện".
- Mã quyền trong danh mục phải tồn tại trong `auth_permission`. Có test kiểm.

### 5.5 Màn hình

Trang "Quản trị hệ thống", 3 tab, bố cục theo admin work.mrecom.vn và giao diện ERP hiện tại:

```
Quản trị hệ thống
[Tổng quan] [Ma trận phân quyền] [Nhật ký thay đổi]

Ma trận phân quyền                         [Tìm quyền…] [Chỉ hiện khác nhau ☐]
                         Cấp bậc                     │ Chức danh
Quyền                    NV  Đội trưởng Leader  CEO  │ HCNS Kế toán Mua hàng … Quản trị
▾ Nhân sự
  Xem hồ sơ nhân sự Team  ☑     ☑        ☑      ☑    │  ☐     ☐       ☐          ☐
  Xem chi tiết HR (CCCD…) ☐     ☐        ☐      ☑    │  ☑     ☐       ☐          ☐  ⚠
  …
Số người:                67     8        5      2    │  3     4       2          1
```

- **Cột:** có số người ở chân. Bấm vào số mở danh sách người (gồm cả người kiêm nhiệm) và nút thêm hoặc bớt kiêm nhiệm.
- **Bấm ô:** đổi ngay, kèm dòng báo "Đã bật … cho Kế toán · Hoàn tác".
- **Dòng nhạy cảm (⚠):** hỏi xác nhận bằng hộp trong app, nêu số người bị ảnh hưởng.
- **Ô khóa (không bấm được, có giải thích khi rê chuột):**
  - "Quản lý phân quyền" và "Xem trang quản trị" của cột CEO.
  - Bỏ "Quản lý phân quyền" ở cột cuối cùng còn quyền đó và còn người đang làm.
- **Tổng quan:** số nhân sự đang làm, số tài khoản đang hoạt động, số Team, số vai trò, lần đổi quyền gần nhất, danh sách đăng nhập gần đây (nếu có dữ liệu phiên).
- **Nhật ký:** các thay đổi `people.access.*`: ai đổi, đổi gì, lúc nào.

### 5.6 Máy chủ

- `GET admin/matrix/`: vai trò, danh mục, ô bật, số người mỗi cột, `version` mỗi vai trò.
- `PUT admin/matrix/cell/` `{role, permission, on, version}`:
  - Một transaction, khóa dòng vai trò. Sai `version` thì trả 409 "Bảng vừa được người khác đổi, tải lại".
  - Kiểm ô khóa và kiểm "còn ít nhất một người đang làm có quyền quản lý phân quyền".
  - Ghi audit `people.access.matrix_changed` {vai trò, quyền, bật/tắt, số người ảnh hưởng}.
- `PUT admin/roles/<key>/members/`: thêm hoặc bớt kiêm nhiệm. Ghi audit `people.access.role_assigned`.
- Hiệu lực ở request kế tiếp của người bị ảnh hưởng. Không cần đăng nhập lại.

### 5.7 Chuyển sang cách mới (một lần)

- **Lệnh `adopt_role_matrix`** mặc định chỉ chạy thử:
  - Tạo vai trò và nhóm.
  - Tính quyền cũ và quyền mới của từng người đang làm.
  - In: số người không đổi, danh sách mã người được thêm quyền hoặc mất quyền, kèm tên quyền.
- Người dùng xem bản tóm tắt. Ai mất quyền cần giữ thì gán kiêm nhiệm hoặc bật ô, rồi mới chạy thật.
- Trước khi chạy thật phải sao lưu `auth_group*`, `auth_user_groups`, `auth_user_user_permissions`.
- Có lệnh quay lui đưa nhóm về như cũ.

### 5.8 Đợt 2 (sau khi đợt 1 chạy ổn, cần duyệt riêng)

- Chuyển các kiểm tra ghi cứng của Lịch, Quản lý Task, Chấm công, Tài liệu mới, Ghi chú sang quyền trong danh mục. Mỗi module một lần đổi, có test giữ nguyên hành vi.
- Tab "Tính năng" như work.mrecom.vn: bật/tắt module theo Team. Máy chủ chặn, không chỉ ẩn menu.
- Quyền CRM vào ma trận (cần xem lại cách CRM nhận quyền từ ERP).

## 6. Kiểm thử

Theo `docs/04-tieu-chi-nghiem-thu.md` và `docs/testing/test-strategy.md`, mỗi endpoint mới phải test:

- Được phép.
- Thiếu quyền.
- Tài khoản bị khóa hoặc nhân sự đã nghỉ.
- Sai `version`.
- Ô khóa.
- Chống tự khóa.
- Không tự cấp kiêm nhiệm cho mình.

Thêm các test:

- Đồng bộ nhóm khi đổi cấp bậc hoặc chức danh.
- `adopt_role_matrix` chạy thử không ghi gì; chạy thật xong thì quyền của người không đổi vai trò giữ nguyên.
- Mọi dòng danh mục có trong `auth_permission`.
- Đổi ô có hiệu lực ở request sau (gọi một endpoint đang kiểm quyền đó).

Giao diện: mockup một file HTML cho người dùng duyệt trước khi lên prod. Kiểm độ tương phản ở 3 giao diện, sáng và tối.

## 7. Để người làm tự quyết

- Tên tiếng Việt và mô tả từng quyền trong danh mục; người dùng xem trên mockup.
- Màu và thứ tự cột.
- Cách hiện số lớn và cách cuộn bảng rộng (dùng lại thanh cuộn của sơ đồ tổ chức).

## 8. Các điểm tôi tự quyết (người dùng kiểm khi đọc)

- Vai trò kiêm nhiệm cho ngoại lệ, thay ô chọn bundle từng người.
- HCNS chỉ giữ phần chênh của HR so với Staff.
- Chỉ CEO và "Quản trị hệ thống" vào trang này và sửa ma trận; HR chỉ được đưa người vào vai trò nhạy cảm qua hồ sơ.
- Đợt 1 không đụng CRM, Lịch, Task, Chấm công, Tài liệu mới, Ghi chú và tab Tính năng.
