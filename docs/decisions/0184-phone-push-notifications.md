# ADR-0184: Thông báo ERP hiện ngoài màn hình khoá điện thoại

- Status: `Accepted`
- Date: `2026-12-23`
- Deciders: `Người dùng (chủ sản phẩm)`
- Related source of truth: `apps/node-backend/schema/erp-push.sql`, `apps/node-backend/packages/erp/src/push_domain/`, `apps/mrerp/frontend/src/push/`, `apps/mrerp/frontend/public/sw.js`
- Related open decision: `Không có`
- Supersedes: `Không có`
- Superseded by: `Không có`
- Status rationale: `Người dùng 23/12/2026: "có cách nào để cái ERP này nhận được thông báo trên điện thoại kiểu thông báo messenger zalo không", "mọi người đều thêm vào màn hình chính rồi nhưng không nhận được thông báo"; duyệt mockup: "Duyệt, làm thật". Cách kỹ thuật do agent chọn.`

## Context

- Thông báo chỉ nằm ở chuông trong ERP; không mở app thì không biết có đơn chờ.
- Mọi người đã thêm ERP vào màn hình chính, là điều kiện bắt buộc của iPhone (iOS 16.4 trở lên).

## Decision

1. Dùng Web Push chuẩn, gửi thẳng qua Apple và Google; không cần app trên App Store / CH Play và không qua dịch vụ trung gian.
2. Mỗi người tự bấm **Bật thông báo** một lần trên từng điện thoại. "Để sau" thì một tuần sau hỏi lại. Máy tính không có phần này.
3. Cài đặt cá nhân chọn được loại. Bật sẵn: Nghỉ phép và yêu cầu; Chấm công; Task, lịch, báo cáo. Tắt sẵn: Bảng tin và tặng sao; Tài liệu và ghi chú. Thông báo tài khoản luôn gửi. Chuông trong ERP không đổi. Từ 24/12/2026: thông báo được nhắc tên (@) cũng luôn gửi, dù loại Bảng tin đang tắt (người dùng báo bị nhắc tên mà điện thoại không báo).
4. Màn hình khoá hiện đủ tiêu đề và nội dung như ở chuông. Bấm vào mở đúng đơn hoặc màn.
5. Máy ngừng nhận khi: tắt ở Cài đặt, đăng xuất, đổi mật khẩu (mở lại ERP thì tự nối lại), khoá tài khoản, nghỉ việc, hoặc người khác đăng nhập trên máy đó.

## Alternatives considered

- Gửi qua Zalo OA hoặc Telegram: không chọn, vì đưa nội dung nội bộ sang bên thứ ba đọc được; Web Push mã hoá để chỉ điện thoại đó mở được.
- Làm app riêng cho iOS / Android: không chọn, tốn công phát hành và mọi người phải cài lại.
- Từng module tự gọi hàm gửi: không chọn. Bảng thông báo là hàng chờ chung, module mới viết vào chuông là tự có thông báo điện thoại.

## Consequences

- SQL `erp-push.sql` phải chạy trước khi đổi backend. Khoá ký của máy chủ tự tạo lần đầu và lưu mã hoá bằng `MRERP_SECRET_KEY`; đổi khoá đó thì điện thoại tự đăng ký lại khi mở ERP.
- `erp-api` xét gửi mỗi 3 giây. Máy chủ dừng quá 10 phút thì thông báo cũ chỉ còn ở chuông. Gửi lỗi thử lại một lần.
- Máy chủ chỉ gọi tới địa chỉ của Apple, Google, Mozilla và Microsoft.
- Thông báo chấm công và tặng sao ở chuông nay mở đúng Chấm công / Đánh giá & Đổi thưởng, trước đây mở Hồ sơ.
- Điện thoại để im lặng, tiết kiệm pin hoặc chặn thông báo thì có thể không báo hoặc báo trễ.
