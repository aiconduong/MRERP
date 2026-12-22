# ADR-0132: Bảng tin cho ghim và sửa bài từ menu "⋯", hộp xác nhận xóa trong app

- Status: `Accepted`
- Date: `2026-12-03`
- Deciders: Người dùng, 03/12/2026: "làm thêm khi bấm vào ... có thêm chức năng ghim và chỉnh sửa", và "làm lại ô thông báo pop up của việc xác nhận xóa".
- Related source of truth: [Yêu cầu Tổng quan, Bảng tin và Công việc](../product/dashboard-feed-task-requirements.md), [Dashboard–Feed–Task contract](../architecture/dashboard-feed-task-contract.md), [ADR-0131](0131-feed-tz-layout-highlights.md)
- Related open decision: `Không có`
- Supersedes: Mục "Edit/pin Feed" trong "Không làm" của yêu cầu Bảng tin, và điểm 2 của ADR-0131 về ghim/sửa. Mention và hashtag vẫn không làm.
- Superseded by: `Không có`
- Status rationale: Người dùng yêu cầu trực tiếp ngày 03/12/2026.

## Decision

1. **Ghim bài.**
   - Ai được ghim: chỉ người có `feed_domain.publish_official_post` (HR/CEO). Leader và Staff không ghim được.
   - Ghim được bài nào: bất kỳ bài nào người đó đang xem được. Ghim không mở rộng người nhận; ai không thuộc người nhận vẫn không thấy bài.
   - Giới hạn: tối đa 3 bài ghim cùng lúc trên toàn công ty. Ghim bài thứ 4 thì trả 400, phải bỏ ghim một bài trước.
   - Thứ tự: bài ghim đứng đầu danh sách, bài ghim sau cùng ở trên cùng, rồi đến các bài khác theo thời gian. Áp dụng cho cả các bộ lọc.
   - Bỏ ghim: làm bằng tay, bài không tự hết hạn ghim.
   - Bài ghim có dải "Bài được ghim".
2. **Sửa bài.**
   - Ai được sửa: chỉ tác giả. HR/CEO có quyền kiểm duyệt cũng không sửa được bài của người khác.
   - Sửa được gì: chỉ nội dung chữ. Người nhận, loại thông báo chính thức, tệp đính kèm và bài được chia sẻ giữ nguyên.
   - Bài không có tệp đính kèm thì không được để trống nội dung. Bài đã xóa không sửa được.
   - Bài đã sửa hiện "Đã chỉnh sửa". Hệ thống không giữ lịch sử các bản cũ.
3. **Xóa.** Hộp xác nhận của trình duyệt ("mrecom.vn cho biết") được thay bằng hộp xác nhận trong app, dùng cho cả xóa bài và xóa bình luận.
   - Con trỏ đứng sẵn ở nút "Hủy".
   - Bấm Esc hoặc bấm ra ngoài hộp thì hủy.
   - Quy tắc xóa mềm giữ nguyên.
4. **API.**
   - `PUT` / `DELETE /api/v1/feed/posts/{uuid}/pin/` để ghim / bỏ ghim.
   - `PATCH /api/v1/feed/posts/{uuid}/` với `{content}` để sửa bài.
   - Mỗi bài trả thêm `pinned`, `can_pin`, `can_edit`, `edited_at`.
   - Migration `feed_domain.0002_post_pin_edit` chỉ thêm 3 cột cho phép rỗng: `pinned_at`, `pinned_by`, `edited_at`.
5. **Audit.**
   - Ghi `feed.post.pinned`, `feed.post.unpinned` và `feed.post.edited`.
   - Riêng `feed.post.edited` chỉ ghi độ dài nội dung trước và sau khi sửa, không ghi nội dung.

## Alternatives considered

- Cho Leader ghim trong Team: không chọn ở bước này. Ghim là việc truyền thông chung, giữ cho HR/CEO như quyền đăng thông báo chính thức.
- Lưu lịch sử bản sửa: không chọn. Người dùng chỉ yêu cầu chỉnh sửa; audit đã ghi lúc sửa.

## Consequences

- Test backend `feed_domain/test_pin_edit.py` kiểm:
  - ghim và bỏ ghim, thứ tự bài;
  - Staff/Leader không ghim được;
  - tối đa 3 bài ghim;
  - không ghim được bài ngoài phạm vi xem;
  - chỉ tác giả sửa được, và chỉ sửa được chữ;
  - không sửa thành bài rỗng, không sửa bài đã xóa;
  - nhân sự đã nghỉ việc bị chặn;
  - audit không chứa nội dung bài.
- Test E2E `feed-pin-edit.spec.ts` kiểm menu "⋯", khung sửa, và hộp xác nhận xóa trong app (Esc hủy, không bật hộp của trình duyệt).

## Bổ sung 22/12/2026: xem ai đã thả cảm xúc

Người dùng: "phải xem được những ai react".

- Bấm cụm biểu tượng cảm xúc ở bài viết hoặc bình luận để mở danh sách: ảnh, tên, Team, loại cảm xúc; lọc theo từng loại.
- Ai xem được bài thì xem được danh sách.
- API: `GET /api/v1/feed/posts/{uuid}/reaction/` và `GET /api/v1/feed/comments/{uuid}/reaction/`. Bình luận đã xóa trả 404.
