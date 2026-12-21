# ADR-0158: Cột phải Bảng tin: 2 mã mới nhất, sinh nhật theo hồ sơ, 3 người nhiều sao

- Status: `Accepted`
- Date: `2026-12-16`
- Deciders: Người dùng, 16/12/2026: "người mới luôn là 2 nhân sự mới nhất (mã số MRE00 càng cao), sinh nhật thì ghi nhận trong hồ sơ nhân sự ngày tháng năm sinh, ghi nhận nhiều sao thì chỉ lấy 3 người cao nhất (không tính MRE0, MRE001 và MRE002)".
- Related source of truth: [ADR-0131](0131-feed-tz-layout-highlights.md), [ADR-0136](0136-winter-effect-newest-newcomer-ranking-redesign.md)
- Related open decision: `Không có`
- Supersedes: luật "người mới 30 ngày" (ADR-0131) và "chỉ chào 1 người mới nhất" (ADR-0136).
- Superseded by: `Không có`
- Status rationale: Người dùng yêu cầu trực tiếp. Không đổi quyền xem.

## Decision

1. **Người mới**:
   - Luôn là 2 người đang làm việc (Thử việc/Chính thức) có số trong mã `MRE…` cao nhất, không giới hạn thời gian.
   - Vẫn không lấy tài khoản admin.
   - Số được so theo giá trị, nên MRE1000 đứng trên MRE105.
2. **Sinh nhật**:
   - Lấy từ ô ngày sinh trong hồ sơ nhân sự, chỉ hiện ngày/tháng như cũ.
   - Ngày 16/12/2026 chưa hồ sơ nào trên prod có ngày sinh (87 người đang làm việc, 0 có ngày sinh), nên khối này trống tới khi HR nhập.
3. **Ghi nhận nhiều nhất**:
   - Chỉ 3 người nhiều sao nhất tháng.
   - Bỏ các tài khoản công ty MRE0/MRE000, MRE001, MRE002 trước khi xếp, nên hạng hiện là 1–3.

## Consequences

- ERP backend: `feed_domain/highlights.ts`. Frontend: `FeedWorkspace.tsx`.
- Không cần đổi bảng.
