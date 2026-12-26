# Trang Quản trị hệ thống và Ma trận phân quyền — Kế hoạch làm

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Trang "Quản trị hệ thống" của ERP có ma trận quyền: cột là cấp bậc và chức danh, hàng là quyền. Bấm ô là đổi quyền thật, máy chủ kiểm.

**Architecture:**
- Mỗi vai trò (cấp bậc, chức danh hoặc vai trò thêm) là một `auth_group` riêng. Bảng `people_domain_role` nối vai trò với nhóm đó.
- Nhóm của một tài khoản = nhóm của các vai trò khớp hồ sơ + nhóm của các vai trò kiêm nhiệm. Việc này do `sync_role_groups` tính lại.
- Lớp kiểm quyền `loadPermissions` giữ nguyên, nên đổi ô có hiệu lực ngay ở request sau.
- Trước khi chạy `adopt_role_matrix --commit`, bảng vai trò trống và mọi thứ chạy như cũ.

**Tech Stack:** Node.js, TypeScript, Fastify `defineView`, Postgres (pglite trong test), vitest, React + Vite (`.tree-build`).

**Spec:** `docs/archive/superpowers/specs/2026-12-16-admin-panel-permission-matrix-design.md`

## Global Constraints

- Không commit hay push khi người dùng chưa bảo. Mỗi task dừng ở bước "test xanh".
- Không ghi cứng tên Team, phòng ban hay cấp bậc MRE vào lõi kiểm quyền (AGENTS.md). Tên vai trò và quyền đi theo dữ liệu (`people_domain_role`, danh mục).
- Endpoint mới fail-closed ở máy chủ. Mỗi endpoint cần test: được phép, thiếu quyền, tài khoản khóa hoặc nhân sự đã nghỉ, sai `version`, ô khóa, chống tự khóa, không tự cấp cho mình.
- Chữ giao diện tiếng Việt, ngắn, không thuyết minh dài.
- Lỗi trả về tiếng Việt, đúng các câu sau:
  - 409 "Bảng vừa được người khác đổi, tải lại."
  - 403 "Cần CEO, Quản trị hoặc HR."
  - 403 "Không được tự cấp quyền cho chính mình."
  - 400 "Phải còn ít nhất một người đang làm quản lý được phân quyền."
- Lên prod cần làm theo thứ tự:
  1. Người dùng duyệt mockup HTML một file.
  2. Sao lưu `auth_group*`, `auth_user_groups`, `auth_user_user_permissions`.
  3. Build image FROM tag đang chạy, đọc `docker ps` ngay trước khi đổi bản.
- Không đưa dữ liệu nhân sự thật vào git, log hay docs.
- Chạy test từ `apps/node-backend`: `npx vitest run <file>`.

## Review Focus

1. **Hai người cùng bấm một ô.** Người bấm sau nhận 409, không ghi đè. Test nằm ở Task 4.
2. **HR đổi chức danh của chính mình sang vai trò nhạy cảm** (ví dụ HCNS tự đặt mình làm Kế toán, nếu cột Kế toán có quyền nhạy cảm). Phải trả 403. Test ở Task 5.
3. **Người đã nghỉ hoặc bị khóa tài khoản vẫn còn trong cột.** Không tính khi đếm người ở chân cột và khi chống tự khóa. Test ở Task 4.
4. **Chức danh có trong hồ sơ nhưng chưa có vai trò** (chức danh cũ "Nhân sự chạy Ads", ô trống). Người đó chỉ nhận vai trò cấp bậc, không lỗi. Test ở Task 2.
5. **Tạo tài khoản mới sau khi đã chuyển.** Tài khoản nhận đúng nhóm vai trò, không còn `People Staff`. Test ở Task 3.

---

### Task 1: ADR-0161, bảng mới và danh mục quyền

**Files:**
- Create: `docs/decisions/0161-admin-panel-permission-matrix.md`.
- Modify: `docs/decisions/README.md` (dòng chỉ mục) và `AGENTS.md` (thêm dòng "Cập nhật được duyệt 16/12/2026" ở cuối).
- Create: `apps/node-backend/schema/erp-role-matrix.sql`.
- Modify: `packages/erp/src/platform/testing.ts` và `packages/erp/src/platform/testing_pg.ts` (thêm file SQL vào cuối danh sách schema).
- Create: `packages/erp/src/people_domain/permission_catalog.ts`.
- Modify: `packages/erp/src/people_domain/capabilities.ts` (thêm 2 hằng).
- Test: `packages/erp/src/people_domain/test_permission_catalog.test.ts`.

**Interfaces:**
- Produces:
  - `HR_OPERATIONS = 'people_domain.hr_operations'` và `ASSIGN_SENSITIVE_ROLE = 'people_domain.assign_sensitive_role'` trong `capabilities.ts`.
  - `interface CatalogEntry { module: string; code: string; label: string; hint: string; sensitive: boolean; also?: string }`.
  - `PERMISSION_CATALOG: CatalogEntry[]`, `catalogByCode(code: string): CatalogEntry | undefined`, `MODULE_ORDER: string[]`.
  - `LOCKED_CELLS: { role_key: string; code: string }[]` = `[{ role_key: 'rank:ceo', code: MANAGE_ACCESS }, { role_key: 'rank:ceo', code: VIEW_ADMIN_PANEL }]`.

- [ ] **Step 1: Viết ADR-0161 theo `docs/decisions/ADR-TEMPLATE.md`**
  - Lấy nội dung từ mục 1–5 của spec. Trạng thái: Đã chấp nhận 16/12/2026.
  - Thêm dòng chỉ mục vào README.
  - Thêm dòng vào AGENTS.md: "**Cập nhật được duyệt 16/12/2026:** [ADR-0161](../../../decisions/0161-admin-panel-permission-matrix.md): trang Quản trị hệ thống có ma trận phân quyền (cột cấp bậc và chức danh, bấm ô đổi thật, có nhật ký); CEO, Quản trị và HR mới đưa người vào vai trò có quyền nhạy cảm."

- [ ] **Step 2: Viết `erp-role-matrix.sql`, chạy lại được nhiều lần**
  - `people_domain_role`: `key varchar(80) PK` (dạng `rank:staff`, `title:Kế toán`, `extra:admin`), `label varchar(80)`, `kind varchar(10) CHECK (kind IN ('rank','title','extra'))`, `match_value varchar(80) NULL`, `group_id int UNIQUE REFERENCES auth_group(id)`, `position int`, `version int NOT NULL DEFAULT 1`.
  - `people_domain_roleassignment`: `id bigserial PK`, `employee_id uuid REFERENCES people_domain_employee(uuid)`, `role_key varchar(80) REFERENCES people_domain_role(key)`, `created_at timestamptz`, `created_by_id int NULL`, `UNIQUE(employee_id, role_key)`.
  - `people_domain_rolematrixbackup`: `user_id int PK`, `groups jsonb`, `direct jsonb`, `taken_at timestamptz`.
  - Hai dòng `auth_permission` cho `hr_operations` và `assign_sensitive_role`, lấy content type `people_domain/employee` bằng SELECT, `WHERE NOT EXISTS`.
  - Thêm `hr_operations` vào nhóm `People HR`. Thêm `assign_sensitive_role` vào `People HR` và `People CEO`. Làm vậy để hành vi trước khi chuyển giữ nguyên.

- [ ] **Step 3: Viết test danh mục (sẽ fail)**
  - `test_every_catalog_code_exists_in_auth_permission`: mọi `code` trong `PERMISSION_CATALOG` có dòng `auth_permission` tương ứng.
  - `test_catalog_covers_every_permission_of_the_old_groups`: hợp quyền của 4 nhóm `People *` sau `seed_demo`, cộng 2 quyền mới, đều nằm trong danh mục.
  - `test_sensitive_rows`: các mã sau có `sensitive === true`: `view_hr_detail`, `change_employee`, `add_employee`, `change_employment_status`, `manage_people_access`, `view_people_admin_panel`, `assign_sensitive_role`, `reset_employee_password`, `manage_employee_account`, `provision_employee_account`, `import_export_employee`, `promote_any_employee`, `manage_organization` (đều thuộc `people_domain.`).
  - `test_side_effect_text`: `view_hr_detail` có `also` chứa "Lịch" và "Tài liệu"; `change_employee` có `also` chứa "mọi hồ sơ".

- [ ] **Step 4: Chạy test, thấy fail**
  - Lệnh: `npx vitest run packages/erp/src/people_domain/test_permission_catalog.test.ts`.
  - Kết quả mong đợi: FAIL, không tìm thấy module `permission_catalog`.

- [ ] **Step 5: Viết `permission_catalog.ts`**
  - Mỗi dòng có nhãn và gợi ý tiếng Việt. Module dùng tên như spec mục 5.4.
  - Quyền nghiệp vụ khác (tiền, duyệt, tài khoản, toàn công ty) cũng đặt `sensitive: true`. Phần này người làm tự quyết.

- [ ] **Step 6: Chạy lại test, thấy pass**
  - Chạy cùng lệnh ở Step 4, kèm `python scripts/check_docs.py` (chạy từ gốc repo).
  - Kết quả mong đợi: test PASS; `check_docs` không có lỗi mới.

### Task 2: Vai trò của một người và đồng bộ nhóm

**Files:**
- Create: `packages/erp/src/people_domain/roles.ts`.
- Test: `packages/erp/src/people_domain/test_roles.test.ts`.

**Interfaces:**
- Consumes: các bảng và hằng của Task 1; `job_titles.ts` (`job_title_options`, các hằng chức danh).
- Produces:
  - `roles_adopted(): Promise<boolean>`: có ít nhất một dòng `people_domain_role`.
  - `seed_roles(): Promise<{ created: string[] }>`: chạy lại không sinh trùng. Tạo vai trò và nhóm `Role · <label>`, rồi gieo quyền đúng như spec mục 5.2:
    - Vai trò `rank:staff`, `rank:captain`, `rank:leader`, `rank:ceo`.
    - Một vai trò `title:<tên>` cho mỗi chức danh: Ads Facebook, Ads Google, Ads TikTok, Ads Shopee, Test, Kế toán, HCNS, Sale, Vận hành, Mua hàng.
    - Vai trò `extra:admin` "Quản trị hệ thống".
  - `roles_of(employee: Employee): Promise<string[]>`: vai trò khớp cấp bậc, khớp chức danh, và các vai trò kiêm nhiệm.
  - `permissions_of_roles(keys: string[]): Promise<Set<string>>`.
  - `sync_role_groups(employee: Employee): Promise<void>`:
    - Không làm gì khi `!roles_adopted()` hoặc nhân sự chưa có tài khoản.
    - Nếu không: đặt nhóm của tài khoản = nhóm của `roles_of`, gỡ 4 nhóm `People *` cũ và các nhóm vai trò khác. Giữ nguyên nhóm ngoài hai loại này (ví dụ `Local Debug Personas`).

- [ ] **Step 1: Viết test (sẽ fail)**
  - `test_not_adopted_sync_is_noop`: chưa gieo vai trò thì nhóm của staff.demo vẫn là `People Staff`.
  - `test_seed_is_idempotent_and_matches_old_groups`: gọi `seed_roles()` hai lần, số dòng không đổi. Quyền của `rank:staff` = quyền của `People Staff`. Quyền của `rank:staff` cộng `title:HCNS` = quyền của `People HR`. Quyền của `rank:ceo` = quyền của `People CEO`.
  - `test_roles_of_rank_title_and_extra`: một staff có chức danh Kế toán và kiêm nhiệm `extra:admin` thì `roles_of` = `['rank:staff','title:Kế toán','extra:admin']`.
  - `test_unknown_or_empty_title_gets_rank_only`: chức danh "Nhân sự chạy Ads" hoặc `''` thì chỉ có `['rank:staff']` (Review Focus 4).
  - `test_sync_replaces_old_groups_and_keeps_others`: sau khi gieo vai trò và gọi sync, tài khoản không còn `People Staff`, có nhóm `Role · Nhân viên`, và vẫn còn `Local Debug Personas` nếu có từ trước.

- [ ] **Step 2: Chạy test, thấy fail**
  - Lệnh: `npx vitest run packages/erp/src/people_domain/test_roles.test.ts`.
  - Kết quả mong đợi: FAIL.

- [ ] **Step 3: Viết `roles.ts` theo các interface trên**

- [ ] **Step 4: Chạy lại test, thấy pass**
  - Chạy cùng lệnh ở Step 2. Kết quả mong đợi: PASS.

### Task 3: Bỏ kiểm theo tên nhóm cũ

**Files:**
- Modify:
  - `packages/erp/src/leave_domain/routing.ts` (`hr_follower_options`).
  - `packages/erp/src/people_domain/attendance_access.ts` (`can_view_attendance_code`).
  - `packages/erp/src/clock_domain/views.ts` (`notifyReviewers`).
- Modify (gọi `sync_role_groups` ngay sau khi gán `People Staff`):
  - `packages/erp/src/identity_domain/accounts.ts:122`.
  - `packages/erp/src/people_domain/services.ts:225`.
  - `packages/erp/src/people_domain/handover_services.ts:111`.
  - `packages/erp/src/people_domain/account_services.ts:70`.
- Test: `packages/erp/src/people_domain/test_role_hr_operations.test.ts`.

**Interfaces:**
- Consumes: `HR_OPERATIONS`, `sync_role_groups`, `seed_roles`.
- Đổi cách kiểm: cả ba chỗ kiểm quyền `people_domain.hr_operations` (`ct.app_label='people_domain' AND p.codename='hr_operations'`), qua nhóm hoặc quyền cấp riêng, thay cho tên nhóm `People HR`. Ở `routing.ts`, dùng lại `employees_with_permission_sql`.
- `notifyReviewers` giữ điều kiện `e.rank = 'ceo' OR` như cũ.

- [ ] **Step 1: Viết test (sẽ fail)**
  - `test_hr_follower_options_follow_hr_operations_permission`: sau khi gieo vai trò và sync, hr.demo (staff, chức danh HCNS) có trong `hr_follower_options`. Tắt `hr_operations` ở `title:HCNS` thì không còn.
  - `test_attendance_code_follows_hr_operations`: kiểm tương tự với `can_view_attendance_code`.
  - `test_new_account_after_adoption_gets_role_groups`: sau khi gieo vai trò, tạo nhân sự có tài khoản qua `create_probation_employee`. Tài khoản có nhóm `Role · Nhân viên`, không có `People Staff` (Review Focus 5).
  - Chạy lại các test cũ để giữ hành vi trước khi chuyển: `leave_domain/test_approver_routing.test.ts`, `people_domain/test_attendance_code.test.ts`, `clock_domain`.

- [ ] **Step 2: Chạy test mới, thấy fail**
  - Lệnh: `npx vitest run packages/erp/src/people_domain/test_role_hr_operations.test.ts`.
  - Kết quả mong đợi: FAIL.

- [ ] **Step 3: Sửa 7 chỗ đã liệt kê ở Files**

- [ ] **Step 4: Chạy lại test mới và test cũ, thấy pass**
  - Lệnh: `npx vitest run packages/erp/src/people_domain packages/erp/src/leave_domain packages/erp/src/clock_domain packages/erp/src/identity_domain`.
  - Kết quả mong đợi: PASS, không thêm test nào fail so với trước khi sửa.

### Task 4: API ma trận và kiêm nhiệm

**Files:**
- Create: `packages/erp/src/people_domain/matrix_services.ts`.
- Modify: `packages/erp/src/people_domain/views.ts`:
  - Thêm `AdminMatrixViewSet`.
  - `AccessViewSet.bundle` trả 410 "Dùng Ma trận phân quyền." khi `roles_adopted()`.
- Modify: `packages/erp/src/people_domain/urls.ts`. Thêm các đường sau, đặt trước dòng `access/`:
  - `${P}admin/overview/`
  - `${P}admin/matrix/`
  - `${P}admin/matrix/cell/`
  - `${P}admin/roles/<key>/members/`
- Test: `packages/erp/src/people_domain/test_role_matrix.test.ts`.

**Interfaces:**
- Consumes: Task 1 (danh mục, `LOCKED_CELLS`), Task 2 (`roles_of`, `sync_role_groups`, `roles_adopted`), `audit()` trong `services.ts`.
- Produces (máy chủ):
  - `GET admin/overview/` → `{ working: number; active_accounts: number; teams: number; roles: number; last_change: { at: string; actor_name: string } | null }`.
  - `GET admin/matrix/` → `{ adopted: boolean; modules: string[]; rows: CatalogEntry[]; hidden_count: number; roles: { key; label; kind; version; members: number; cells: string[] }[]; locked: { role_key; code }[] }`.
    - `members` chỉ đếm người đang làm (Thử việc/Chính thức) có tài khoản đang hoạt động.
    - `cells` là các mã quyền trong danh mục mà vai trò có.
  - `PUT admin/matrix/cell/` body `{ role_key: string; code: string; on: boolean; version: number }` → `{ version: number; affected: number }`.
  - `GET admin/roles/<key>/members/` → `{ employee_uuid; employee_code; display_name; team_name; via: 'profile' | 'extra' }[]`.
  - `PUT admin/roles/<key>/members/` body `{ employee_uuid: string; on: boolean }` → `204`. Chỉ thêm hoặc bớt kiêm nhiệm.
- Luật trong `matrix_services.ts`:
  - `set_matrix_cell({ actor, role_key, code, on, version })`:
    1. Kiểm theo thứ tự:
       - cần `MANAGE_ACCESS`;
       - `code` phải có trong danh mục;
       - ô thuộc `LOCKED_CELLS` → 400 "Ô này bị khóa.";
       - khóa dòng vai trò `FOR UPDATE`, sai `version` → 409.
    2. Thêm hoặc bớt `auth_group_permissions`.
    3. Nếu `code === MANAGE_ACCESS && !on`: đếm người đang làm, không phải superuser, tài khoản hoạt động, còn quyền này. Bằng 0 thì ném lỗi chống tự khóa; transaction được hoàn lại.
    4. Tăng `version`, ghi audit `people.access.matrix_changed` với `{ role_key, code, on, affected }`.
  - `set_role_member({ actor, role_key, employee_uuid, on })`:
    - Cần `MANAGE_ACCESS`; chỉ áp cho nhân sự đang làm.
    - Thêm kiêm nhiệm cho chính mình → 403 "Không được tự cấp quyền cho chính mình."
    - Gọi `sync_role_groups`, ghi audit `people.access.role_assigned`.
    - Bỏ kiêm nhiệm `extra:admin` cũng chạy luật chống tự khóa.

- [ ] **Step 1: Viết test (sẽ fail)**
  - `test_ceo_reads_matrix_staff_and_leader_get_403`.
  - `test_toggle_cell_takes_effect_next_request`: gieo vai trò và sync, tắt `view_company_directory` ở `rank:leader`. Lần gọi tiếp `GET /api/v1/people/employees/` của leader.demo chỉ còn thấy chính mình. Bật lại thì thấy cả Team.
  - `test_stale_version_409` (Review Focus 1): hai lần PUT cùng `version`, lần thứ hai trả 409.
  - `test_locked_cell_400`: tắt `manage_people_access` ở `rank:ceo` thì nhận 400.
  - `test_last_manager_cannot_be_removed`: chỉ còn `extra:admin` giữ `manage_people_access`, và nhân sự CEO ở trạng thái Nghỉ việc. Tắt ô đó ở `extra:admin` → 400 (Review Focus 3).
  - `test_locked_account_not_counted`: tài khoản bị khóa không tính vào `members`.
  - `test_cell_change_audited` và `test_self_extra_role_403`.
  - `test_bundle_410_after_adoption`.

- [ ] **Step 2: Chạy test, thấy fail**
  - Lệnh: `npx vitest run packages/erp/src/people_domain/test_role_matrix.test.ts`.
  - Kết quả mong đợi: FAIL.

- [ ] **Step 3: Viết `matrix_services.ts`, các view và khai báo đường API**

- [ ] **Step 4: Chạy lại test, thấy pass**
  - Chạy cùng lệnh ở Step 2. Kết quả mong đợi: PASS.

### Task 5: Sửa hồ sơ không được cấp lén quyền nhạy cảm

**Files:**
- Modify: `packages/erp/src/people_domain/services.ts` (`_update_employee_details`, khoảng dòng 250–375):
  - Luật cấp bậc:
    - Khi `roles_adopted()`: cho đổi sang `leader`/`ceo` nếu người sửa có `ASSIGN_SENSITIVE_ROLE`.
    - Khi chưa chuyển: giữ câu lỗi cũ.
  - Trước khi lưu: tính `before = permissions_of_roles(roles_of(locked))` và `after` theo hồ sơ mới.
    - Nếu `after` có quyền nhạy cảm mà `before` không có:
      - người sửa là chính người đó → 403 "Không được tự cấp quyền cho chính mình.";
      - người sửa thiếu `ASSIGN_SENSITIVE_ROLE` → 403 "Cần CEO, Quản trị hoặc HR.".
    - Kiểm này chỉ chạy khi `roles_adopted()`.
  - Sau khi lưu: gọi `sync_role_groups(updated)`. Chuyển trạng thái (`employment`) cũng gọi `sync_role_groups`.
- Test: `packages/erp/src/people_domain/test_role_profile_guard.test.ts`.

**Interfaces:**
- Consumes: `roles_of`, `permissions_of_roles`, `sync_role_groups`, `roles_adopted`, `catalogByCode(...).sensitive`, `ASSIGN_SENSITIVE_ROLE`.

- [ ] **Step 1: Viết test (sẽ fail)**
  - `test_hr_moves_person_to_hcns`: hr.demo đổi người trong BackOffice sang HCNS → 200, và người đó có quyền `view_hr_detail`.
  - `test_leader_cannot_grant_sensitive_title`: bật `view_hr_detail` ở `title:Kế toán`. leader.demo đổi người trong Team sang Kế toán → 403 "Cần CEO, Quản trị hoặc HR.".
  - `test_leader_changes_plain_title`: leader.demo đổi người sang Ads Google (không có quyền nhạy cảm) → 200.
  - `test_hr_cannot_self_grant` (Review Focus 2): hr.demo tự đổi chức danh của mình sang vai trò có thêm quyền nhạy cảm → 403.
  - `test_ceo_promotes_to_leader_in_profile`: ceo.demo đặt rank `leader` → 200, và người đó có nhóm `Role · Leader`.
  - `test_rank_rule_unchanged_before_adoption`: chưa gieo vai trò thì đặt rank `leader` → 400 với câu lỗi cũ.

- [ ] **Step 2: Chạy test, thấy fail**
  - Lệnh: `npx vitest run packages/erp/src/people_domain/test_role_profile_guard.test.ts`.
  - Kết quả mong đợi: FAIL.

- [ ] **Step 3: Sửa `services.ts` như mục Files**

- [ ] **Step 4: Chạy lại test và các test hồ sơ cũ, thấy pass**
  - Lệnh: `npx vitest run packages/erp/src/people_domain`.
  - Kết quả mong đợi: PASS.

### Task 6: Lệnh chuyển `adopt_role_matrix`

**Files:**
- Create: `packages/erp/src/people_domain/management/commands/adopt_role_matrix.ts`.
- Test: `packages/erp/src/people_domain/management/commands/adopt_role_matrix.test.ts`.

**Interfaces:**
- `handle(options: { commit?: boolean; rollback?: boolean; drop_direct?: boolean; actor_user_id: number; stdout? }): Promise<{ same: number; changed: { employee_code: string; added: string[]; removed: string[] }[]; direct: { employee_code: string; codes: string[] }[] }>`.
- Mặc định chạy thử: làm mọi thứ trong `atomic` rồi hoàn lại (cùng mẫu với `grant_star_allowance.ts`). Các bước:
  1. Chụp nhóm và quyền cấp riêng hiện tại của mọi tài khoản vào `people_domain_rolematrixbackup`.
  2. Gọi `seed_roles()`.
  3. Gọi `sync_role_groups` cho mọi nhân sự có tài khoản.
  4. So quyền trước và sau.
- Bản in ra chỉ có mã nhân sự và mã quyền, không in tên hay dữ liệu cá nhân.
- `--commit` ghi thật. `--drop-direct` xóa quyền cấp riêng của tài khoản không phải superuser.
- `--rollback`:
  - Trả nhóm và quyền cấp riêng về đúng bản chụp.
  - Xóa `people_domain_roleassignment`, `people_domain_role` và các nhóm `Role · *`.

- [ ] **Step 1: Viết test (sẽ fail)**
  - `test_dry_run_writes_nothing`: chạy thử xong thì bảng vai trò vẫn trống và nhóm không đổi.
  - `test_commit_keeps_everyone_same_permissions`: với dữ liệu `seed_demo`, `changed.length === 0`. Riêng người có quyền cấp riêng thì hiện ở `direct`.
  - `test_rollback_restores_groups`: chạy `--commit`, rồi `--rollback`. Nhóm của mọi tài khoản trở về như trước, và `roles_adopted()` là false.

- [ ] **Step 2: Chạy test, thấy fail**
  - Lệnh: `npx vitest run packages/erp/src/people_domain/management/commands/adopt_role_matrix.test.ts`.
  - Kết quả mong đợi: FAIL.

- [ ] **Step 3: Viết lệnh**

- [ ] **Step 4: Chạy lại test, thấy pass**
  - Chạy cùng lệnh ở Step 2. Kết quả mong đợi: PASS.

### Task 7: Màn Quản trị hệ thống và mockup

**Files** (thư mục `C:\Users\PC\Desktop\MRERP-dreams\apps\mrerp\frontend\.tree-build`):
- Modify: `src/api.ts`. Thêm các kiểu `AdminOverview`, `MatrixData`, `MatrixRole`, `CatalogRow`, `RoleMember` và các hàm:
  - `adminOverview()`
  - `adminMatrix()`
  - `setMatrixCell(body)`
  - `roleMembers(key)`
  - `setRoleMember(key, body)`
- Modify: `src/admin/AdminWorkspace.tsx`:
  - Tiêu đề "Quản trị hệ thống".
  - 3 tab: Tổng quan, Ma trận phân quyền, Nhật ký thay đổi.
  - Bỏ bảng chọn bundle khi `adopted`. Nếu chưa chuyển thì giữ bảng cũ, kèm dòng "Ma trận chưa bật".
- Create: `src/admin/PermissionMatrix.tsx` và `src/admin/matrix.css`.
- Modify: `mockups/giao-dien-moi/main.tsx`. Thêm trang "Quản trị" với dữ liệu giả gồm: 4 cột cấp bậc, 10 cột chức danh, "Quản trị hệ thống", khoảng 70 hàng.

**Interfaces:**
- Consumes: các hình dạng API của Task 4.
- Hành vi bảng:
  - Đầu cột (nhóm Cấp bậc | Chức danh | Thêm) và cột tên quyền dính khi cuộn.
  - Module gập/mở được.
  - Có ô "Tìm quyền…" và công tắc "Chỉ hiện khác nhau".
  - Hàng nhạy cảm có ⚠. Hàng có tác dụng phụ hiện dòng nhỏ "Kèm theo: …".
- Bấm ô:
  - Ô thường: gọi `setMatrixCell`, hiện dòng báo "Đã bật … cho … · Hoàn tác".
  - Ô nhạy cảm: hỏi trước bằng `ConfirmDialog` có sẵn, nêu số người bị ảnh hưởng.
  - Ô khóa: bị vô hiệu, rê chuột thấy lý do.
  - Gặp 409: tải lại bảng, báo "Bảng vừa được người khác đổi, tải lại."
- Chân cột hiện số người. Bấm vào mở khung danh sách người, có thêm và bớt kiêm nhiệm.
- Thanh cuộn ngang dùng lại `PanScroll` của sơ đồ tổ chức.

- [ ] **Step 1: Kiểm kiểu**
  - Lệnh: `npx tsc --noEmit -p tsconfig.app.json` (trong `.tree-build`).
  - Kết quả mong đợi: không có lỗi mới. Các lỗi sẵn có ở `src/tasks/*` thì bỏ qua.

- [ ] **Step 2: Build và đóng gói mockup**
  - Build: `OUT_DIR=<scratch> node_modules/.bin/vite build --config mockups/giao-dien-moi/vite.single.config.ts`.
  - Đóng gói: `python mockups/giao-dien-moi/pack.py <OUT> MRERP/output/mockups/quan-tri-ma-tran-20261216.html`.
  - Chép bản đóng gói vào `output/mockups/mockups/giao-dien-moi/index.html`.
  - Kết quả mong đợi: có file HTML.

- [ ] **Step 3: Mở mockup qua cấu hình "mockup-output" và kiểm**
  - Trang Quản trị mở được, không lỗi trong console.
  - Bấm ô nhạy cảm thì hiện hộp xác nhận. Ô khóa bị vô hiệu.
  - Độ tương phản chữ ≥ 4,5 ở 3 giao diện × sáng/tối, đo bằng bộ đo đã dùng ở sơ đồ tổ chức.

- [ ] **Step 4: Gửi file mockup cho người dùng duyệt**
  - Dừng tại đây. Chỉ lên prod sau khi người dùng duyệt, theo Global Constraints.
