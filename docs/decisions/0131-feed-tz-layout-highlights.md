# ADR-0131: Bảng tin theo bố cục tz, cột phải sinh nhật – người mới – ghi nhận, lọc bài

- Status: `Accepted`
- Date: `2026-12-03`
- Deciders: Người dùng, 03/12/2026: "cập nhật màn hình bảng tin ở vps hiện tại dựa trên bảng tin của tz, tôi muốn xem mockup trước khi đưa lên vps". Duyệt mockup `output/mockups/bang-tin-moi.html` cùng ngày: "Ổn, làm thật".
- Related source of truth: [Yêu cầu Tổng quan, Bảng tin và Công việc](../product/dashboard-feed-task-requirements.md), [Dashboard–Feed–Task contract](../architecture/dashboard-feed-task-contract.md), [ADR-0020](0020-stars-redemption-and-recognition.md) (sao ghi nhận), [ADR-0123](0123-report-new-view-and-clean-theme.md) (bảng màu "Sáng")
- Related open decision: `Không có`
- Supersedes: Giao diện Bảng tin cũ (ADR-0011 giữ nguyên quy tắc nghiệp vụ).
- Superseded by: [ADR-0132](0132-feed-pin-and-edit.md) cho phần ghim và sửa bài (điểm 2).
- Status rationale: Người dùng yêu cầu trực tiếp và duyệt mockup ngày 03/12/2026.

## Context

- "tz" là app nhân sự riêng của công ty (Node.js), có Bảng tin bố cục 3 cột:
  - ô đăng bài gọn;
  - rê chuột vào "Thích" thì hiện dải cảm xúc;
  - bình luận dạng bong bóng ngay dưới bài;
  - cột phải có sinh nhật, nhân sự mới, xếp hạng ghi nhận.
- Bảng tin ERP cũ đúng nghiệp vụ nhưng giao diện dày: dải 5 nút cảm xúc luôn hiện, chọn người nhận luôn mở, không có cột phải.

## Decision

1. **Chỉ đổi giao diện theo tz.** Quy tắc Bảng tin của ADR-0011 giữ nguyên:
   - người nhận: công ty, Team hoặc từng người;
   - chỉ HR/CEO đăng thông báo chính thức;
   - bình luận trả lời một cấp;
   - 5 loại cảm xúc cố định;
   - chia sẻ chỉ được thu hẹp người nhận;
   - xóa mềm.
2. **Không lấy các chức năng tz đang thuộc mục "Không làm" của ERP:** ghim bài, sửa bài, gắn tên @, hashtag. Thông báo chính thức có dải "Thông báo chính thức" và viền xanh, thay cho bài ghim của tz.
3. **Cột phải.** Mỗi khối tải riêng; khối lỗi thì hiện trống, Bảng tin vẫn chạy.
   - **Sinh nhật trong tháng:** chỉ ngày/tháng, không bao giờ trả năm. Nút "Chúc mừng" chỉ hiện với người sinh nhật hôm nay, bấm thì mở ô đăng bài điền sẵn lời chúc.
   - **Chào mừng người mới:** người có ngày vào làm trong 30 ngày qua. Nút "Chào" mở ô đăng bài điền sẵn lời chào.
   - Hai khối trên chỉ gồm nhân sự đang thử việc hoặc chính thức. Họ tên và Team vốn đã hiện cho mọi nhân sự ở ô chọn người nhận.
   - **Ghi nhận nhiều nhất tháng:** dùng API xếp hạng sao có sẵn (`/api/v1/rewards/leaderboard/`). Chỉ hiện với ai có `rewards_domain.view_rewards`.
4. **Lọc bài:** "Tất cả", "Thông báo chính thức" (`?filter=official`), "Team của tôi" (`?filter=team`, bài gửi tới Team của người xem).
   - Lọc chạy trong phạm vi bài người đó đã được xem.
   - Giá trị lạ trả 400.
5. **API mới:** `GET /api/v1/feed/highlights/` trả `birthdays` và `newcomers`.
   - Cần nhân sự đang làm việc và có `feed_domain.view_post`.
   - Chỉ đọc, không migration.
6. **Giao diện:** CSS riêng `src/feed/feed.css`, gói dưới lớp `.fd`, nên các quy tắc Bảng tin cũ trong `App.css`/`clean.css` không còn áp vào màn này.

## Alternatives considered

- Chép nguyên tz, gồm ghim, @mention, hashtag: không chọn, vì các mục này đang nằm trong "Không làm" của ERP.
- Hiện cả năm sinh hoặc tuổi: không chọn; ngày sinh là dữ liệu hồ sơ HR.

## Consequences

- Thêm một endpoint đọc và một tham số lọc. Không đổi model, quyền hay dữ liệu.
- Ngày sinh và ngày vào làm phải được HR nhập ở hồ sơ thì hai khối mới có người.
- Test:
  - Backend `feed_domain/test_highlights.py`:
    - không trả năm sinh;
    - không liệt kê người đã nghỉ;
    - nhân sự không còn làm việc hoặc thiếu quyền bị chặn;
    - lọc không vượt phạm vi xem.
  - E2E `feed-redesign.spec.ts`: HR ở 1280/375 px; Staff không có khối xếp hạng; Bảng tin vẫn chạy khi API highlights lỗi.
  - E2E `feed-social.spec.ts`: đổi selector theo giao diện mới.
