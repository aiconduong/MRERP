# ADR-0175: Leader đọc báo cáo của cả Team trong một danh sách chung

- Status: `Accepted`
- Date: `2026-12-19`
- Deciders: `Người dùng (chủ sản phẩm)`
- Related source of truth: `apps/node-backend/packages/erp/src/report_domain/views.ts`
- Related open decision: `Không có`
- Supersedes: `Cách Leader xem theo tab Ads / Test / Báo cáo khác của ADR-0174`
- Superseded by: `Không có`
- Status rationale: `Người dùng 19/12/2026: "cái này không hợp lí, view như ảnh phải ở chung để leader xem được luôn nhân sự nào chưa gửi"; duyệt mockup "Duyệt, làm thật".`

## Context

- ADR-0174 chia báo cáo thành ba tab. Leader phải mở từng tab mới biết ai chưa gửi, và ở Báo cáo khác người chưa gửi không có nhãn nào.

## Decision

1. Leader và CEO mở Báo cáo là thấy **một danh sách mọi người mình dẫn dắt**, chia thành Chưa gửi, Đã gửi, Nghỉ. Không còn tab Ads / Test / Báo cáo khác; có nút lọc theo vị trí. Tuần và Tháng cũng là một danh sách.
2. Ở danh sách Ngày, người viết Ads / Test được tính theo báo cáo đó; người làm cả hai mà mới gửi một thì ghi "Còn thiếu Ads" hoặc "Còn thiếu Test". Vị trí khác được tính theo báo cáo ngày.
3. Báo cáo ngày / tuần / tháng **vẫn không bắt buộc** (ADR-0174): người chưa gửi có trong số đếm và trong mục Chưa gửi, nhãn màu xám, không bị tính là thiếu hay muộn.
4. Leader nhắc được cả người chưa gửi báo cáo không bắt buộc, mỗi người một lần mỗi giờ. Lời nhắc khi đó không ghi hạn. Không nhắc người nghỉ cả kỳ hoặc chưa vào làm.
5. Kỳ đang chạy thì ai đi làm cũng hiện và nhắc được, kể cả trước mốc bắt đầu tính báo cáo (`report_domain_setting.start_on`); mốc này chỉ quyết định khi nào tính thiếu. Kỳ cũ trước mốc và người chưa vào làm ở kỳ đang xem thì không hiện. Báo cáo người ngoài Team gửi riêng nằm ở mục "Gửi cho bạn", không tính vào số đếm.
6. Màn viết của nhân sự và quyền đọc giữ nguyên.

## Consequences

- `GET reports/team/` và `reports/role/team/` trả thêm `asked` cho mỗi người: người đó có đi làm trong kỳ, nên Leader có thể hỏi báo cáo.
- Danh sách Ngày ghép từ các API đã có (báo cáo ngày và từng loại Ads / Test), không thêm API hay bảng mới.

## Verification

- `npx vitest run packages/erp/src/report_domain`, gồm test nhắc báo cáo không bắt buộc, người nghỉ và người chưa vào làm.
- Bấm thử giao diện thật với máy chủ thật trên máy và dữ liệu giả, máy tính 1360 px và điện thoại 390 px.
