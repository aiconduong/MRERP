# ADR 20261226: Thanh ngang chuyển sản phẩm và khung Nexora theo bản cuối

Bốn sản phẩm (ERP, CRM, Trello, Tài sản) nằm trên một thanh ngang dưới logo; khung Nexora của ERP và CRM theo bản giao diện cuối 16/12.

- Status: `Accepted`
- Date: `2026-12-26`
- Deciders: `Người dùng (chủ sản phẩm)`
- Related source of truth: `apps/mrerp/frontend/src/components/ProductSwitcher.tsx`, `apps/mrerp/frontend/src/components/TopTools.tsx`, `apps/mrerp/frontend/src/theme/skins.css`
- Related open decision: `Không có`
- Supersedes: `Không có`
- Superseded by: `Không có`
- Status rationale: `Người dùng yêu cầu ngày 26/12/2026: "chuyển đổi qua lại cần là thanh ngang" và "giao diện nexora đang không được như zip cho cả 4 app"; duyệt mockup cùng ngày ("Duyệt, lên dev").`

## Context

Bộ chuyển sản phẩm là menu thả xuống và chỉ ERP có. CRM quay về ERP bằng mục "Về MRERP". Khung Nexora thiếu ô tìm, nút sáng/tối ghi chữ và nút Tạo mới so với bản cuối.

## Decision

1. Thanh ngang sản phẩm ở dưới logo của ERP và CRM, mọi giao diện. Menu thả xuống ở logo giữ nguyên.
2. ERP ↔ CRM chuyển trong cùng tab. Trello và Tài sản mở tab mới.
3. Quyền không đổi: Trello và Tài sản chỉ hiện khi tài khoản có quyền; CRM hiện khóa khi đang tạm dừng (ADR-0166).
4. Thanh ẩn khi menu thu gọn; trên điện thoại nằm trong tấm menu.
5. CRM bỏ mục "Về MRERP" khi menu mở; khi menu thu gọn (Báo cáo chi phí, Quảng cáo) vẫn còn biểu tượng "Về MRERP".
6. Thanh trên có ô Tìm nhanh (Ctrl K) ở mọi giao diện: tìm màn mà menu đang hiện, và ở ERP tìm thêm nhân sự theo quyền xem sẵn có.
7. Nexora: nút sáng/tối ghi chữ, nút Tạo mới (mở màn tương ứng), thẻ tài khoản có viền, bỏ dòng đường dẫn. Nút thu menu vẫn ở mép menu.

## Consequences

- Chỉ đổi giao diện; không đổi máy chủ, dữ liệu hay quyền.
- Trello (MREKANBAN) và Tài sản (ASSETCONTROL) là kho mã riêng, chưa có thanh này và chưa theo Nexora.
- Các màn bên trong chưa được so từng màn với bản cuối.
