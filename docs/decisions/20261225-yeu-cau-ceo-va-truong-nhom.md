# ADR 20261225: CEO tạo yêu cầu mua như Sếp duyệt, Trưởng nhóm theo mốc 500.000

Đổi vai người tạo của hai nhóm: CEO không qua bước duyệt nào, Trưởng nhóm của Team không có Leader dùng mốc của nhân sự.

- Status: `Accepted`
- Date: `2026-12-25`
- Deciders: `Người dùng (chủ sản phẩm)`
- Related source of truth: `apps/node-backend/packages/erp/src/approval_domain/access.ts`, `apps/node-backend/packages/erp/src/approval_domain/services.ts`
- Related open decision: `Không có`
- Supersedes: `Vai của CEO và Trưởng nhóm ở mục 2 của ADR-0205; người chi Thiết bị do CEO tạo ở ADR-0203`
- Superseded by: `Không có`
- Status rationale: `Người dùng duyệt TASK-CT-025 ngày 25/12/2026.`

## Decision

1. Khi tạo yêu cầu mua, CEO (`rank = ceo`) có vai `director`: vào thẳng bước chi với mọi số tiền, chọn quỹ khi tạo ở cả 4 loại (kể cả quỹ gốc), tạo được Đồ dùng hành chính. Người giữ quỹ đã chọn là người chi. Tài khoản Admin giữ vai `lead`.
2. Đơn của CEO ghi "CEO tự tạo." ở các bước bị bỏ, và báo cho cả Sếp duyệt lẫn Kế toán BackOffice. Đơn do Sếp duyệt tạo giữ như cũ.
3. Chỉ đổi việc tạo. CEO không có thêm quyền duyệt, quản lý quỹ hay cài đặt. Trình ký vẫn phải chọn người duyệt.
4. Trưởng nhóm của Team không có Leader (ADR-0182) có vai `staff`: mốc 500.000. Leader thật giữ 1.000.000. Trưởng nhóm có chức danh HCNS hoặc giữ vị trí mua hàng vẫn theo vai `hr`.
5. Bước Leader của chính Trưởng nhóm vẫn được bỏ, nên đơn Nguyên liệu trong mốc của họ không ai duyệt. Họ vẫn duyệt bước Leader cho nhân sự trong Team.

## Consequences

- Không đổi cơ sở dữ liệu.
- Đơn Thiết bị CEO đã gửi theo luật cũ và đã qua bước HCNS kiểm tra vẫn do HCNS mua hàng chi.
- Số thực chi lệch vẫn chờ Sếp duyệt, kể cả đơn của CEO (ADR-0208).
