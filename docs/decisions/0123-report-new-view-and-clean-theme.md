# ADR-0123: Báo cáo chi phí có kiểu xem Mới, bỏ hàng tab tên nhân sự, và giao diện sáng

- Status: `Accepted`
- Date: `2026-12-02`
- Deciders: Người dùng, 02/12/2026. Người dùng chê giao diện "AI slop / template", duyệt mockup `output/mockups/ui-v2.html` qua nhiều vòng và gửi prompt "Làm thật theo mẫu output/mockups/ui-v2.html".
- Related source of truth: [Yêu cầu CRM](../product/crm-requirements.md), [DESIGN.md](../../DESIGN.md), [ADR-0073](0073-product-reporting-references.md), [ADR-0122](0122-manual-report-tabs-and-code-orders.md)
- Related open decision: `Không có`
- Supersedes: Cách đặt tab tên từng nhân sự trên hàng tab của Báo cáo (ADR-0073 cập nhật 01/12 và ADR-0122 phần vị trí tab). Hướng thị giác "Yellow Thread" của DESIGN.md.
- Superseded by: `Không có`
- Status rationale: Người dùng duyệt mockup và yêu cầu làm thật ngày 02/12/2026.

## Context

- Leader phản hồi bảng 30 cột ngày quá bừa bộn, khó thấy tình trạng Team.
- Hàng tab dài vì mỗi nhân sự một tab.
- Giao diện cũ (nền ngả vàng, chữ Barlow, nhiều màu trong bảng) bị chê thiếu chuyên nghiệp.

## Decision

1. **Nút Cũ / Mới** ở Báo cáo chi phí (Tổng hợp MKT, Tổng hợp sản phẩm, màn từng nhân sự). Mặc định là Mới. Lựa chọn nhớ trong trình duyệt của người xem (`localStorage`, chỉ là tiện ích; không có thì vẫn chạy).
   - **Cũ:** giữ nguyên bảng mỗi ngày một cột như đang có.
   - **Mới · Tổng hợp MKT:** mỗi nhân sự một dòng, người cần chú ý nằm trên. Cột: Tình trạng, Doanh số, CPQC, %CPQC, Số đơn, So 7 ngày trước, dải cột nhỏ từng ngày, ngày gần nhất có số.
   - **Mới · Tổng hợp sản phẩm và màn nhân sự:** biểu đồ theo ngày (cột doanh số, chấm %CPQC, vạch ngưỡng) và bảng sản phẩm chia theo tuần 7 ngày tính từ ngày đầu kỳ.
2. **Tình trạng** chỉ là cách đọc lại số đã có, dùng đúng ngưỡng %CPQC hiện hành (đến 30%, trên 30% đến 33%, trên 33%): Tốt, Cần xem, Vượt ngưỡng. "Ngừng 2 ngày" khi hai ngày gần nhất có số của Team mà người đó không có doanh số lẫn chi phí. Không đổi cách tính số nào.
3. **Bỏ tab tên nhân sự khỏi hàng tab.** Hàng tab còn Tổng hợp MKT, Tổng hợp sản phẩm. Bấm tên nhân sự trong bảng (cả Cũ và Mới) mở màn của người đó, vẫn là địa chỉ `tab=products&employee=<uuid>`. Danh sách người từng có tab (tự động và thêm tay theo ADR-0122) nằm trong menu "Nhân sự"; có nút ‹ › để đổi người. Nút thêm tab và bỏ tab thêm tay giữ nguyên quyền Leader/CEO.
4. **Số tiền** hiển thị đầy đủ theo đồng như bảng cũ.
5. **Giao diện sáng** cho MRERP và MRECRM: chữ IBM Plex Sans, màu nhấn xanh `#2563eb`, menu bên trong mờ và thu gọn được, bo góc 5 px, vàng MR ECOM chỉ ở logo. Token ở `apps/mrerp/frontend/src/theme/clean.css`.

## Alternatives considered

- Bảng theo tuần (bấm tuần mở 7 ngày) và bản đồ ô màu 30 ngày cho Tổng hợp MKT: có trong mockup, người dùng chọn "Tình trạng nhân sự".
- Dải hai hàng ô màu ở màn nhân sự: người dùng chê rối, thay bằng biểu đồ.

## Consequences

- Không đổi backend, API, quyền hay cách tính. Server vẫn là nơi chặn quyền xem báo cáo của từng người.
- Test cũ kiểm bảng theo ngày chạy ở kiểu Cũ (đặt trong `playwright.config.ts`); kiểu Mới có `e2e/crm-report-new-view.spec.ts`.
- Target từng nhân sự chưa có dữ liệu nên kiểu Mới chưa có cột Target; ô TARGET/ADS của Team vẫn chỉ có ở kiểu Cũ.
- Các màn khác của MRERP (Tổng quan, Nhân sự, Yêu cầu…) mới đổi màu, chữ và khung; bố cục riêng từng màn làm ở các đợt sau.
