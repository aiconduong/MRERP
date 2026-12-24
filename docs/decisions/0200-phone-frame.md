# ADR-0200: Khung điện thoại mới cho ERP

- Status: `Accepted`
- Date: `2026-12-24`
- Deciders: `Người dùng (chủ sản phẩm)`
- Related source of truth: `apps/mrerp/frontend/src/App.tsx`, `apps/mrerp/frontend/src/theme/dreams-shell.css`, `apps/mrerp/frontend/src/chat/ChatWorkspace.tsx`, `apps/mrerp/frontend/e2e/phone-shell.spec.ts`
- Related open decision: `Không có`
- Supersedes: `Thanh dưới điện thoại làm ngày 24/12/2026 (Bảng tin, Task, Chấm công, Nghỉ, Menu) và tấm menu dạng lưới 4 cột`
- Superseded by: `Không có`
- Status rationale: `Người dùng yêu cầu ngày 24/12/2026: "giao diện điện thoại cho hiện tại đang cực kỳ tệ (cả IOS lẫn android)", "menu hiện ở khắp mọi nơi", "view phần tin nhắn không được hiện ra menu"; duyệt kế hoạch, thêm "cần 1 cái nút để thu gọn lại cái menu đó giống pc"; duyệt mẫu màn hình cùng ngày ("Duyệt, lên dev").`

## Context

- Trên điện thoại mỗi màn có ba lớp khung (thanh trên, thanh dưới, thẻ viền), cuộc trò chuyện chỉ còn khoảng nửa màn hình.
- Thanh dưới hiện cả khi đang gõ tin nhắn và không có Tin nhắn.
- Cửa sổ hẹp hơn 1024px (Mac cửa sổ nhỏ, iPad) nhận nguyên bố cục điện thoại.

## Decision

1. **Mốc kích thước.** Dưới 768px là khung điện thoại. Từ 768px menu nằm bên trái; từ 768 đến 1023px mặc định là dải icon, bấm nút ở mép để mở rộng.
2. **Thanh dưới** có Bảng tin, Tin nhắn, Chấm công, Task, Thêm. Tin nhắn hiện số tin chưa đọc, không tính cuộc trò chuyện đã tắt báo. Nghỉ & Công nằm trong Thêm.
3. **Thu gọn thanh dưới.** Nút ở giữa mép trên của thanh thu nó lại thành một nút nhỏ ở đáy màn hình. Máy nhớ lựa chọn này.
4. **Thêm** mở một tấm từ dưới lên: thẻ tài khoản ở đầu, các màn xếp thành danh sách theo nhóm, mỗi dòng một mục.
5. **Tin nhắn.** Mở một cuộc trò chuyện trên điện thoại thì thanh trên và thanh dưới ẩn, ô nhập nằm sát đáy và theo bàn phím. Nút Back của máy đóng cuộc trò chuyện.
6. Thanh trên điện thoại cao 48px; đường dẫn và tiêu đề lặp không hiện trên điện thoại.
7. Trang tính cả tai thỏ và thanh home (`viewport-fit=cover`); trên iOS ô nhập cỡ chữ 16px để máy không tự phóng to.

## Consequences

- Chỉ đổi cách hiển thị: không đổi quyền, dữ liệu hay máy chủ. Số tin chưa đọc lấy từ danh sách cuộc trò chuyện sẵn có, hỏi lại mỗi phút.
- CRM chưa đổi, làm đợt sau.

## Chưa làm

- Rà từng màn nghiệp vụ trên điện thoại (bảng công, bảng lương, tuyển dụng).
