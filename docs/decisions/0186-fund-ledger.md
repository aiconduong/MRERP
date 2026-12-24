# ADR-0186: Quỹ có sổ thu chi, số còn lại được âm, người giữ xem quỹ và vị trí Sếp duyệt

- Status: `Accepted`
- Date: `2026-12-23`
- Deciders: `User`
- Related source of truth: `apps/node-backend/packages/erp/src/rewards_domain/fund_ledger.ts`, `apps/node-backend/packages/erp/src/rewards_domain/funds.ts`, `apps/node-backend/packages/erp/src/approval_domain/models.ts`
- Related open decision: `Không có`
- Supersedes: `ADR-0169 (một phần)`
- Superseded by: `Thay một phần bởi [ADR-0199](0199-fund-roles-and-director-rights.md) (quỹ con không âm, không sửa thẳng số còn lại, chỉ Sếp duyệt thay đổi quỹ)`
- Status rationale: `User chốt 23/12/2026: quỹ có sổ thu chi, cho phép số còn lại âm, người giữ quỹ xem được quỹ của mình, và thêm vị trí Sếp duyệt trong Cài đặt Yêu cầu để quản lý mọi quỹ như CEO.`

## Context

- Theo [ADR-0169](0169-reward-funds.md), mỗi quỹ chỉ lưu một số `amount >= 0`, không có sổ thu chi, và chỉ CEO, HCNS/Kế toán/Leader Team BackOffice được xem.
- Để chuẩn bị nối quỹ với luồng Yêu cầu chính thức (chi từ quỹ, tạm ứng chuyển giữa hai quỹ), cần có sổ thu chi (`rewards_domain_fundentry`), cho phép số dư quỹ âm, mở quyền xem cho người giữ quỹ, và thêm vị trí **Sếp duyệt** (`director`) cấu hình động trong Cài đặt Yêu cầu.

## Decision drivers

- Minh bạch lịch sử biến động số dư của từng quỹ, chống ghi trùng theo `request_id` khi nối với Yêu cầu.
- Cho phép ghi nhận khoản chi/tạm ứng ngay cả khi số dư quỹ chưa đủ (số còn lại âm).
- Người giữ quỹ theo dõi được quỹ mình giữ mà không có quyền sửa/xóa hay xem quỹ khác.
- Không hard-code tên người quản lý quỹ ở cấp Sếp duyệt; chọn qua Cài đặt Yêu cầu.

## Decision

1. **Sổ thu chi quỹ (`rewards_domain_fundentry`)**:
   - Mọi thay đổi lên `rewards_domain_fund.amount` đều ghi một dòng sổ trong cùng transaction (`opening`, `manual`, `late_fines`, `request_out`, `advance_in`, `advance_out`), lưu `delta`, `balance_after`, `note`, `actor_id` (tùy chọn) và `request_id` (duy nhất theo `(request_id, fund_id, kind)`).
   - Quỹ đang có số dư khác 0 khi mở sổ tự động có một dòng `opening` ("Số dư đầu khi mở sổ").
   - API `GET /api/v1/rewards/funds/<uuid>/entries/?before=<id>` trả tối đa 50 dòng mới nhất trước.
2. **Số còn lại được âm**:
   - Bỏ ràng buộc `amount >= 0` ở CSDL và khi sửa/ghi sổ (`-999.999.999.999` đến `999.999.999.999`). Tạo quỹ mới vẫn yêu cầu `amount >= 0`.
   - Giao diện hiển thị số âm màu đỏ (`text-danger`), thanh tiến độ ngân sách chặn dưới ở `0%`.
3. **Quyền xem của người giữ quỹ**:
   - Nhân sự đang làm việc, có `VIEW_REWARDS`, đang là `keeper_id` của ít nhất một quỹ chưa xóa thấy tab Quỹ, xem được các quỹ mình giữ và sổ thu chi/ảnh của các quỹ đó; mọi thao tác ghi, quỹ khác, `options/`, `late-fines/` trả 403.
4. **Vị trí "Sếp duyệt" (`director`)**:
   - Thêm vị trí đơn người `director` ("Sếp duyệt") vào `ApprovalPosition` và màn Cài đặt Yêu cầu (chỉ CEO/Admin sửa).
   - Người giữ vị trí `director` có toàn quyền xem, thêm, sửa, xóa mọi quỹ như CEO (`can_manage_funds`). Ở giai đoạn này `director` chưa cấp thêm quyền xem Yêu cầu hay Lưu trữ.

## Trade-offs và giới hạn

- Dòng sổ thu chi là bất biến: không sửa, không xóa; khi nhập nhầm số liệu, người quản lý sửa lại "Số còn lại" của quỹ để hệ thống tự ghi một dòng `manual` mới bù trừ.

## Security and authorization impact

- Quyền quản lý và xem quỹ tiếp tục được kiểm tra fail-closed ở server; `manages_funds` / `sees_funds` ở `rewards/wallet/` chỉ phục vụ hiển thị giao diện.

## Data and contract impact

- Bảng mới `rewards_domain_fundentry` và nới `CHECK` trên `rewards_domain_fund.amount` qua `apps/node-backend/schema/erp-fund-ledger.sql`.

## Validation

- Unit & API tests trong `rewards_domain` (`test_funds.test.ts`, `test_late_fines.test.ts`) và `approval_domain` (`access.test.ts`), cùng typecheck và lint frontend/backend.

## Documentation updates

- Cập nhật [ADR-0169](0169-reward-funds.md), [docs/decisions/README.md](README.md) và [AGENTS.md](../../AGENTS.md).

## Approval record

- Người chấp nhận: User
- Ngày chấp nhận: 2026-12-23
- Bằng chứng/xác nhận: Chốt yêu cầu trong TASK-034.
