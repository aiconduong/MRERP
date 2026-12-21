# ADR-0153: Yêu cầu tuyển không cần JD

- Status: `Accepted`
- Date: `2026-12-15`
- Deciders: Người dùng, 15/12/2026: "kể cả không có JD thì vẫn phải được làm chứ", rồi "để nguyên ngắn gọn như hiện tại, chỉ fix lỗi không đăng tin tuyển được luôn".
- Related source of truth: [Yêu cầu mở rộng HR](../product/hr-expansion-requirements.md)
- Related open decision: `Không có`
- Supersedes: phần "gửi duyệt phải chọn JD" của [ADR-0042](0042-recruitment-jd-documents.md) và luật "tin không JD thiếu hạn thì không công khai".
- Superseded by: `Không có`
- Status rationale: Người dùng yêu cầu trực tiếp. Từ khi lên Node (ADR-0143) kho Tài liệu cũ trống, và ADR-0152 đã thay màn Tài liệu, nên không còn JD nào để chọn: không ai tạo được yêu cầu tuyển.

## Decision

1. Form "Tạo yêu cầu tuyển" giữ nguyên các ô (Team, Vị trí, Số lượng).
   - Không có JD nào để chọn thì ô Vị trí là ô gõ tên vị trí.
   - Có JD thì ô chọn có thêm "Vị trí khác (chưa có JD)", chọn mục này thì gõ tên.
2. Yêu cầu không gắn JD chỉ cần tên vị trí để gửi duyệt và để HR duyệt. Địa điểm, hình thức, mô tả, yêu cầu, quyền lợi, hạn nhận hồ sơ không bắt buộc; ô nào có thì tin tuyển hiện ô đó.
3. Tin tuyển không có hạn nhận hồ sơ vẫn công khai, kể cả khi không gắn JD, và nhận hồ sơ tới khi HR đóng. Tin có hạn đã qua vẫn ẩn như cũ.
4. Yêu cầu chọn JD giữ luật cũ của ADR-0042 (JD phải còn hiệu lực, có bản tĩnh).

## Consequences

- Sửa `validate_publishable` và bộ lọc tin công khai trong `apps/node-backend/packages/erp/src/recruitment_domain`; form `HiringEditor` của frontend. Không đổi bảng.
- Lúc quyết, các bảng tuyển dụng trên prod Node bắt đầu trống (ADR-0143), nên không có tin cũ thiếu hạn nào tự lộ ra.
- Quay lui: đổi lại image backend và frontend trước.
