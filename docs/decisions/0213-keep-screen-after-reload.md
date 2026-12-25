# ADR-0213: Tải lại trang (F5) ở nguyên màn, tab và bộ lọc đang làm

- Status: `Accepted`
- Date: `2026-12-25`
- Deciders: `User (Product Owner)`
- Related source of truth: `apps/mrerp/frontend/src/ui/kept.ts`, `apps/mrerp/frontend/src/App.tsx`
- Related open decision: `Không có`
- Supersedes: `Không có` (thay ý 3 của ADR-0181 ở phần "tải lại trang kế tiếp")
- Superseded by: `Không có`
- Status rationale: `Góp ý #2 của nhân sự: bấm F5 thì bị đưa về màn mở đầu và mất bộ lọc.`

## Context

- F5 luôn mở "Màn hình khi mở app" (ADR-0181), nên người đang làm ở màn khác phải tìm lại màn, tab và bộ lọc.

## Decision

1. **Tải lại** thì mở đúng màn đang đứng, kể cả Trang cá nhân đang xem. **Mở mới** (tab mới, mở lại app, gõ địa chỉ, link) thì như ADR-0181.
2. Thứ tự khi mở: chưa xác nhận hồ sơ, màn đang đứng (chỉ khi tải lại), link mở thẳng một màn, màn hình khi mở app.
3. Hai màn giữ thêm tab và bộ lọc: **Quản lý Task** (kiểu xem, phạm vi, nhóm, phân loại, các ô lọc, tìm kiếm, sắp xếp, số dòng) và **Báo cáo** (tab, loại kỳ, kỳ, vị trí, ngày của Báo cáo Ads / Test).
4. Hôm nay và kỳ hiện tại không được lưu: F5 sau nửa đêm mở ngày mới, không ghi chữ nhầm vào ngày cũ.
5. Lưu trong `sessionStorage` theo từng nhân sự, chỉ trong tab đó. Rời màn bằng menu, đăng xuất hoặc đổi người thì xoá. Giá trị không còn hợp lệ (nhóm đã xoá, người không còn việc) thì về mặc định.
6. Không giữ: số trang, người hoặc việc đang mở, hộp thoại, chữ đang soạn, vị trí cuộn. CRM đã theo địa chỉ web nên không đổi.

## Alternatives considered

- Đưa màn và bộ lọc lên địa chỉ web như CRM: không chọn, vì link gửi cho người khác sẽ kèm bộ lọc riêng và phải sửa mọi màn.
- Lưu trong `localStorage`: không chọn, vì mở app mới sẽ không còn vào màn đã chọn.

## Consequences

- Trình duyệt chặn `sessionStorage` thì F5 về màn hình mở đầu như trước.
- Màn khác muốn giữ bộ lọc thì dùng `useKept`.
