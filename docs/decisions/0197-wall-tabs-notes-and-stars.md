# ADR-0197: Trang cá nhân có tab Lưu bút và Sao

- Status: `Accepted`
- Date: `2026-12-24`
- Deciders: `Người dùng (chủ sản phẩm)`
- Related source of truth: `apps/mrerp/frontend/src/feed/WallWorkspace.tsx`, `apps/node-backend/packages/erp/src/feed_domain/views.ts`
- Related open decision: `Không có`
- Supersedes: `Mục 8 (phần ngày vào công ty và dòng sinh nhật) và mục 12 (tên bốn tab) của ADR-0195`
- Superseded by: `Không có`
- Status rationale: `Người dùng yêu cầu ngày 24/12/2026: "bỏ phần vào công ty và sinh nhật đi", "4 cái tất cả lời nhắn bài viết ảnh đang không có gì khác nhau, nghĩ ra cái nào đặc sắc hơn đi"; duyệt mẫu màn hình có nêu rõ tab Sao công khai người tặng và lời nhắn: "Duyệt, làm tiếp".`

## Context

- Bốn tab của ADR-0195 (Tất cả / Lời nhắn / Bài viết / Ảnh) cùng một dòng bài, chỉ khác bộ lọc. Trang còn trống thì bốn tab trông y hệt nhau.
- Lời nhắn kèm khi tặng sao trước đây chỉ người nhận thấy, trong ví của mình. Bảng xếp hạng chỉ công khai tổng số sao.

## Decision

1. Dưới tên không còn dòng "Vào công ty" và "Sinh nhật". Đúng ngày sinh nhật vẫn có dải "Hôm nay là sinh nhật …" và viền ảnh. API trang cá nhân thôi trả ngày vào công ty.
2. Bốn tab, mỗi tab một cách hiển thị: **Dòng thời gian** (mọi bài, có ô viết), **Lưu bút** (bài người khác viết lên trang, dạng giấy nhớ hai cột, màu theo người viết, bấm thì tới bài), **Sao** (tổng sao trong năm, cột theo tháng, danh sách ai tặng mấy sao kèm lời nhắn), **Ảnh** (lưới ảnh). Bỏ tab Bài viết vì trùng Dòng thời gian.
3. Tab Sao công khai người tặng, số sao và lời nhắn của các lần tặng trong năm hiện tại cho mọi người có quyền xem Đổi thưởng. Áp cho cả các lần tặng trước ngày này. Người không có quyền đó không thấy tab.
4. Tổng sao gồm cả sao quản lý cấp; phần này hiện thành một dòng "Trong đó N sao do quản lý cấp", không nêu ai cấp hay lý do.
5. Số dư ví, sao đã đổi quà và sao người đó tặng đi vẫn là riêng tư.
6. Tab trống có lời và nút riêng: "Viết lưu bút", "Tặng sao cho …" (mở Đánh giá & Đổi thưởng), "Đăng ảnh".

## Not doing

- Tặng sao ngay trên trang cá nhân, ẩn từng lời nhắn, xem sao của các năm trước.

## Consequences

- `GET /api/v1/feed/walls/<uuid hoặc mã>/` thêm `star_gifts` (tối đa 500 lần, mới nhất trước; `null` khi thiếu quyền) và `counts.notes`, bỏ `person.joined_on`. Không đổi bảng dữ liệu, không có file SQL.
- Người tặng sao cần biết lời nhắn từ nay ai cũng đọc được.
- Giao diện mới cần máy chủ mới: đổi máy chủ trước, giao diện sau.

## Verification

- `feed_domain/wall.test.ts`: danh sách sao đúng người nhận, đúng năm, đủ trường; thiếu quyền xem Đổi thưởng thì không có danh sách và không có tổng; đếm lưu bút không tính bài chủ trang tự viết.
- `e2e/wall.spec.ts`: không còn dòng Vào công ty / Sinh nhật; Lưu bút, Sao, Ảnh hiển thị khác nhau; bấm lưu bút tới bài; bốn tab không tràn ngang trên điện thoại.
