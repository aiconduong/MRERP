# ADR-0191: Số trên màn là bộ lọc, và "Team hôm nay" cho mọi nhân sự

- Status: `Accepted`
- Date: `2026-12-24`
- Deciders: `Người dùng (chủ sản phẩm)`
- Related source of truth: `apps/node-backend/packages/erp/src/clock_domain/views.ts`, `apps/mrerp/frontend/src/ui/FilterCards.tsx`, [hợp đồng Nghỉ & Công](../architecture/leave-attendance-contract.md)
- Related open decision: `Không có`
- Supersedes: `ADR-0167 (một phần: thẻ vị trí ở Nhân sự đổi thành nút lọc)`
- Superseded by: `Không có`
- Status rationale: `Người dùng duyệt mẫu bản 2 ngày 24/12/2026.`

## Context

- Ở Nghỉ phép, ô số và ba ô chọn cùng là bộ lọc nhưng không khớp nhau: số đếm hôm nay, danh sách ra mọi ngày.
- Ở Nhân sự, 8 ô chiếm chỗ, số không đổi theo nhau và người tạm nghỉ, đã nghỉ không có ô.
- Nhân sự cần biết hôm nay trong Team ai đi làm, ai nghỉ.

## Decision

1. Con số trên bộ lọc luôn bằng số người hoặc đơn mà danh sách hiện khi bấm vào.
2. Nghỉ phép có 5 ô: chờ duyệt, nghỉ hôm nay, đến muộn hôm nay, về sớm hôm nay, tất cả đơn. Loại đơn, trạng thái, thời gian chỉ hiện ở "Tất cả đơn".
3. Nhân sự dùng tab trạng thái và nút vị trí ngay trên bảng; số đếm theo mọi lựa chọn đang bật.
4. Tab "Team hôm nay" cho mọi nhân sự (trừ CEO), mở sẵn với người không duyệt đơn. Thấy Team chính, Team thứ hai và Team mình dẫn dắt.
5. Máy chủ chỉ trả tên, mã, Team và tình trạng: đi làm, làm remote, nghỉ cả ngày hoặc nửa buổi, ngày nghỉ, chưa chấm công. Không trả lý do nghỉ, đơn muộn/sớm hay giờ chấm.

## Consequences

- Nhân sự muốn sửa đơn của mình bấm thêm một lần vào "Đơn của tôi".
- Đồng nghiệp cùng Team biết ai nghỉ; lý do vẫn chỉ người duyệt, HCNS và chính người đó thấy.
- Không có thay đổi bảng dữ liệu.

## Verification

- `test_team_today.test.ts`: phạm vi Team, nửa buổi, đơn chờ duyệt, lần chấm bị từ chối, người đã nghỉ việc, không lộ lý do.
- `e2e/number-filters.spec.ts`: số khớp danh sách ở Nghỉ phép và Nhân sự, Team hôm nay mở sẵn.
